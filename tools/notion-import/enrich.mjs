#!/usr/bin/env node
// convert.mjs が作ったJSONの空欄を埋めて、別フォルダへ書き出す（元のJSONは変更しない）。
//   1. 企業情報（Gemini + Google検索）: 正式名称（例: Google → Google LLC）・公式サイトURL・カタカナ名・本社の都道府県。
//      空欄のものだけ埋める。企業が特定できない（confident=false）ときは何も埋めない。
//   2. 応募日（コード）: 同じ学生×同じ企業の記録のうち、いちばん古い実施日を、応募日が空の応募回に入れる。
//      機械的に決まるのでGeminiは使わない。
// 使い方（リポジトリのルートで）:
//   $env:GEMINI_API_KEY = "..."
//   node tools/notion-import/enrich.mjs --model <モデル名> --in tools/notion-import/data/json --out tools/notion-import/data/json-filled
// オプション:
//   --no-company        企業情報を調べない（応募日だけ埋める。APIキー・モデル不要）
//   --companies <file>  GeminiのWeb画面で調べた結果（list-companies.mjs の出力に対する {"companies":[...]}）を使う。
//                       APIキー・モデル不要。一覧にない企業は調べずに「要確認」へ回す。
//   --fields name,url,kana,prefectures   埋める企業項目を絞る（既定: すべて）
//   --no-search         Google検索を使わない（URLの正確さが落ちる）
//   --no-verify         取得したURLへ実際にアクセスして確認する処理を省く
//   --refresh           企業情報のキャッシュを使わず調べ直す
//   --concurrency 3, --rpm 10
// 結果: --out のJSON、data/company-cache.json（企業情報のキャッシュ）、data/enrich-report.md（埋めた内容と根拠）。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

const ALL_FIELDS = ['name', 'url', 'kana', 'prefectures'];
// prettier-ignore
const PREFECTURES = [
    '北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県', '茨城県', '栃木県',
    '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県', '新潟県', '富山県', '石川県', '福井県',
    '山梨県', '長野県', '岐阜県', '静岡県', '愛知県', '三重県', '滋賀県', '京都府', '大阪府',
    '兵庫県', '奈良県', '和歌山県', '鳥取県', '島根県', '岡山県', '広島県', '山口県', '徳島県',
    '香川県', '愛媛県', '高知県', '福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県',
    '鹿児島県', '沖縄県',
];
// すでに法人格が付いている名前は、正式名称の補完を調べない。
const FORMAL_NAME =
    /株式会社|有限会社|合同会社|合資会社|一般社団法人|一般財団法人|公益社団法人|公益財団法人|社会福祉法人|学校法人|医療法人|㈱|（株）|\(株\)|\b(inc|llc|ltd|corp|corporation|co|gmbh|g\.k|k\.k)\b/i;
// 公式サイトとして使わないドメイン。
const NOT_OFFICIAL_SITE =
    /(^|\.)(mynavi|rikunabi|rikunabi-next|wantedly|indeed|en-japan|doda|gaishishukatsu|onecareer|unistyleinc|linkedin|facebook|twitter|x|instagram|youtube|wikipedia|vertexaisearch\.cloud\.google)\.(com|jp|net|org|co\.jp|ne\.jp)$/i;

const COMPANY_SCHEMA = {
    type: 'object',
    required: ['confident'],
    properties: {
        nameOfficial: { type: ['string', 'null'] },
        nameKatakana: { type: ['string', 'null'] },
        prefectures: { type: 'array', items: { type: 'string' } },
        websiteUrl: { type: ['string', 'null'] },
        confident: { type: 'boolean' },
        note: { type: ['string', 'null'] },
    },
};

function parseArgs(argv) {
    const args = {
        model: null,
        companiesFile: null,
        input: null,
        output: null,
        company: true,
        search: true,
        verify: true,
        refresh: false,
        fields: new Set(ALL_FIELDS),
        concurrency: 3,
        rpm: 10,
    };
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        if (a === '--model') args.model = argv[(i += 1)];
        else if (a === '--in') args.input = argv[(i += 1)];
        else if (a === '--out') args.output = argv[(i += 1)];
        else if (a === '--companies') args.companiesFile = argv[(i += 1)];
        else if (a === '--no-company') args.company = false;
        else if (a === '--no-search') args.search = false;
        else if (a === '--no-verify') args.verify = false;
        else if (a === '--refresh') args.refresh = true;
        else if (a === '--fields') {
            const list = String(argv[(i += 1)] ?? '')
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
            const bad = list.filter((f) => !ALL_FIELDS.includes(f));
            if (bad.length || !list.length) {
                throw new Error(`--fields は ${ALL_FIELDS.join(',')} から選ぶ`);
            }
            args.fields = new Set(list);
        } else if (a === '--concurrency') args.concurrency = Math.max(1, Number(argv[(i += 1)]) || 1);
        else if (a === '--rpm') args.rpm = Math.max(1, Number(argv[(i += 1)]) || 1);
        else throw new Error(`Unknown argument: ${a}`);
    }
    if (!args.input || !args.output) {
        throw new Error('Usage: enrich.mjs [--model <name>] --in <dir> --out <dir> [--no-company]');
    }
    if (args.company && !args.model && !args.companiesFile) {
        throw new Error('--model が必要（企業情報を調べない場合は --no-company、結果ファイルを使う場合は --companies）');
    }
    return args;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function trimOrNull(v) {
    if (typeof v !== 'string') return null;
    const t = v.trim();
    return t === '' ? null : t;
}

function normalizeName(s) {
    return String(s).normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

// 'YYYY/MM/DD'（または YYYY-MM-DD）が実在する日付なら 'YYYY/MM/DD' を返す。
function normDate(v) {
    const t = trimOrNull(v);
    const m = t && /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(t);
    if (!m) return null;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
        return null;
    }
    return `${m[1]}/${String(mo).padStart(2, '0')}/${String(d).padStart(2, '0')}`;
}

async function listJson(dir) {
    const out = [];
    for (const name of (await readdir(dir)).sort()) {
        const p = path.join(dir, name);
        if ((await stat(p)).isDirectory()) out.push(...(await listJson(p)));
        else if (name.toLowerCase().endsWith('.json')) out.push(p);
    }
    return out;
}

function addFill(entry, field, from, to) {
    entry.enrichment ??= { filled: [] };
    entry.enrichment.filled.push({ field, from: from ?? null, to });
}

// ---------- Gemini ----------

function extractJson(text) {
    const s = text.indexOf('{');
    const e = text.lastIndexOf('}');
    if (s < 0 || e < s) throw new Error(`JSON が見つからない: ${text.slice(0, 200)}`);
    return JSON.parse(text.slice(s, e + 1));
}

async function askGemini({ apiKey, model, systemPrompt, text, useSearch, throttle }) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const body = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text }] }],
        generationConfig: {
            temperature: 0,
            // 検索ツールとJSONスキーマ指定は併用できないモデルがあるため、検索ありのときは本文からJSONを取り出す。
            ...(useSearch
                ? {}
                : { responseMimeType: 'application/json', responseJsonSchema: COMPANY_SCHEMA }),
        },
    };
    if (useSearch) body.tools = [{ google_search: {} }];

    for (let attempt = 1; attempt <= 6; attempt += 1) {
        await throttle();
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
            body: JSON.stringify(body),
        });
        if (res.ok) {
            const json = await res.json();
            const cand = json.candidates?.[0];
            const out = (cand?.content?.parts ?? []).map((p) => p.text ?? '').join('');
            if (!out) throw new Error(`empty response (finishReason=${cand?.finishReason})`);
            if (cand.finishReason && cand.finishReason !== 'STOP') {
                throw new Error(`finishReason=${cand.finishReason}`);
            }
            const seen = new Set();
            const sources = [];
            for (const c of cand.groundingMetadata?.groundingChunks ?? []) {
                const uri = c.web?.uri;
                if (uri && !seen.has(uri)) {
                    seen.add(uri);
                    sources.push({ title: c.web?.title ?? null, uri });
                }
            }
            return { data: extractJson(out), sources: sources.slice(0, 3) };
        }
        const retryable = res.status === 429 || res.status >= 500;
        const detail = (await res.text()).slice(0, 300);
        if (!retryable || attempt === 6) throw new Error(`HTTP ${res.status}: ${detail}`);
        const retryAfter = Number(res.headers.get('retry-after')) || 0;
        await sleep(res.status === 429 ? Math.max(retryAfter * 1000, 30000) : 2000 * 2 ** (attempt - 1));
    }
    throw new Error('unreachable');
}

// ---------- 企業情報 ----------

// 実在しそうなURLだけを残す（検索結果のリダイレクト・求人サイト・SNSは除く）。
async function cleanUrl(raw, verify) {
    const t = trimOrNull(raw);
    if (!t) return null;
    let u;
    try {
        u = new URL(t);
    } catch {
        return null;
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (NOT_OFFICIAL_SITE.test(u.hostname)) return null;
    if (/(^|\.)google\.com$/i.test(u.hostname) && u.pathname.startsWith('/search')) return null;
    if (verify) {
        try {
            const res = await fetch(u, {
                redirect: 'follow',
                signal: AbortSignal.timeout(10000),
                headers: { 'user-agent': 'Mozilla/5.0 (compatible; CareerLinkImport/1.0)' },
            });
            await res.body?.cancel();
            // ボット除けの 401/403/405/429 はサイトが存在する扱い
            if (res.status >= 400 && ![401, 403, 405, 429].includes(res.status)) return null;
        } catch {
            return null;
        }
    }
    return u.href.length <= 2048 ? u.href : null;
}

async function sanitizeCompany(raw, verify) {
    const kanaRaw = trimOrNull(raw?.nameKatakana)?.normalize('NFKC') ?? null;
    return {
        confident: raw?.confident === true,
        nameOfficial: trimOrNull(raw?.nameOfficial)?.slice(0, 255) ?? null,
        nameKatakana: kanaRaw && /^[ァ-ヶー・ ]+$/.test(kanaRaw) ? kanaRaw.slice(0, 255) : null,
        prefectures: [
            ...new Set(
                (Array.isArray(raw?.prefectures) ? raw.prefectures : [])
                    .map(trimOrNull)
                    .filter((p) => p && PREFECTURES.includes(p)),
            ),
        ].slice(0, 3),
        websiteUrl: await cleanUrl(raw?.websiteUrl, verify),
        note: trimOrNull(raw?.note),
    };
}

function groupCompanies(items) {
    const groups = new Map();
    for (const item of items) {
        const name = trimOrNull(item.entry?.company?.nameOfficial);
        if (!name) continue;
        const key = normalizeName(name);
        if (!groups.has(key)) groups.set(key, { key, name, entries: [] });
        groups.get(key).entries.push(item.entry);
    }
    return [...groups.values()];
}

function needsLookup(group, fields) {
    const blank = (e, f) => {
        if (f === 'url') return !trimOrNull(e.company.websiteUrl);
        if (f === 'kana') return !trimOrNull(e.company.nameKatakana);
        return !(Array.isArray(e.company.prefectures) && e.company.prefectures.length);
    };
    if (fields.has('name') && !FORMAL_NAME.test(group.name)) return true;
    return ['url', 'kana', 'prefectures'].some(
        (f) => fields.has(f) && group.entries.some((e) => blank(e, f)),
    );
}

function buildLookupText(group) {
    const locations = new Set();
    const sites = new Set();
    const notes = [];
    for (const e of group.entries) {
        for (const p of e.company.prefectures ?? []) locations.add(p);
        if (trimOrNull(e.company.websiteUrl)) sites.add(e.company.websiteUrl);
        if (trimOrNull(e.unmapped)) notes.push(e.unmapped.trim());
    }
    return [
        `企業名: ${group.name}`,
        `勤務地（記録にあったもの）: ${[...locations].join('、') || 'なし'}`,
        `公式サイト（記録にあったもの）: ${[...sites].join('、') || 'なし'}`,
        `補足メモ: ${notes.join('\n').slice(0, 1500) || 'なし'}`,
    ].join('\n');
}

function applyCompany(group, info, fields, report) {
    const label = group.name;
    if (!info.confident) {
        report.unresolved.push(`${label}: 企業を特定できず何も埋めなかった${info.note ? `（${info.note}）` : ''}`);
        return;
    }
    const lines = [];

    if (fields.has('name') && info.nameOfficial) {
        const oldKey = normalizeName(group.name);
        const newKey = normalizeName(info.nameOfficial);
        if (newKey !== oldKey) {
            // 別の会社名への置き換えは受け付けない（入力の企業名を含む形だけ）
            // 人が確認済みの一覧（--companies）から来た名前は、略称や表記ゆれ（例: (株)ユニシス）を正式名称へ直すため許可する。
            if (info.supplied || newKey.includes(oldKey)) {
                for (const e of group.entries) {
                    const from = e.company.nameOfficial;
                    e.company.aliases = [...new Set([...(e.company.aliases ?? []), from])];
                    e.company.nameOfficial = info.nameOfficial;
                    addFill(e, 'company.nameOfficial', from, info.nameOfficial);
                }
                lines.push(`正式名称: ${group.name} → ${info.nameOfficial}`);
            } else {
                report.unresolved.push(
                    `${label}: 正式名称の候補「${info.nameOfficial}」は入力の企業名を含まないため採用しなかった`,
                );
            }
        }
    }

    const fillBlank = (field, getter, setter, value, show) => {
        if (value === null || (Array.isArray(value) && !value.length)) return;
        let count = 0;
        for (const e of group.entries) {
            if (!getter(e)) {
                setter(e, value);
                addFill(e, `company.${field}`, null, value);
                count += 1;
            }
        }
        if (count) lines.push(`${show}: ${Array.isArray(value) ? value.join('、') : value}`);
    };
    if (fields.has('url')) {
        fillBlank(
            'websiteUrl',
            (e) => trimOrNull(e.company.websiteUrl),
            (e, v) => {
                e.company.websiteUrl = v;
            },
            info.websiteUrl,
            '公式サイト',
        );
    }
    if (fields.has('kana')) {
        fillBlank(
            'nameKatakana',
            (e) => trimOrNull(e.company.nameKatakana),
            (e, v) => {
                e.company.nameKatakana = v;
            },
            info.nameKatakana,
            'カタカナ名',
        );
    }
    if (fields.has('prefectures')) {
        fillBlank(
            'prefectures',
            (e) => Array.isArray(e.company.prefectures) && e.company.prefectures.length,
            (e, v) => {
                e.company.prefectures = [...v];
            },
            info.prefectures,
            '本社の都道府県',
        );
    }
    if (lines.length) {
        report.companies.push({ name: label, lines, note: info.note, sources: info.sources ?? [] });
    }
}

// GeminiのWeb画面で得た {"companies":[{input, ...}]} をキャッシュへ取り込む（input の正規化名がキー）。
async function seedCacheFromFile(file, cache, args, cachePath) {
    const json = JSON.parse(await readFile(file, 'utf8'));
    const list = Array.isArray(json) ? json : json.companies;
    if (!Array.isArray(list)) throw new Error(`${file}: companies 配列が見つからない`);
    let n = 0;
    for (const raw of list) {
        const input = trimOrNull(raw?.input);
        if (!input) continue;
        cache[normalizeName(input)] = {
            ...(await sanitizeCompany(raw, args.verify)),
            supplied: true,
            sources: [],
        };
        n += 1;
    }
    writeFileSync(cachePath, JSON.stringify(cache, null, 2) + '\n', 'utf8');
    console.log(`loaded ${n} companies from ${file}`);
}

async function enrichCompanies(items, args, report, cachePath) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey && !args.companiesFile) {
        throw new Error('Set GEMINI_API_KEY（企業情報を調べない場合は --no-company）');
    }
    const systemPrompt = await readFile(path.join(here, 'company-prompt.md'), 'utf8');
    const cache = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf8')) : {};
    if (args.companiesFile) await seedCacheFromFile(args.companiesFile, cache, args, cachePath);

    let nextAt = 0;
    const gap = 60000 / args.rpm;
    async function throttle() {
        const at = Math.max(Date.now(), nextAt);
        nextAt = at + gap;
        if (at > Date.now()) await sleep(at - Date.now());
    }

    const groups = groupCompanies(items).filter((g) => needsLookup(g, args.fields));
    console.log(`companies to look up: ${groups.length}`);

    let next = 0;
    async function worker() {
        while (next < groups.length) {
            const group = groups[next++];
            try {
                let info = args.refresh && !cache[group.key]?.supplied ? null : cache[group.key];
                if (!info && (!apiKey || !args.model)) {
                    report.unresolved.push(`${group.name}: 結果ファイルにも無く、APIも使わないため調べなかった`);
                    console.log(`skip ${group.name} (not in supplied list)`);
                    continue;
                }
                if (!info) {
                    const { data, sources } = await askGemini({
                        apiKey,
                        model: args.model,
                        systemPrompt,
                        text: buildLookupText(group),
                        useSearch: args.search,
                        throttle,
                    });
                    info = { ...(await sanitizeCompany(data, args.verify)), sources };
                    cache[group.key] = info;
                    writeFileSync(cachePath, JSON.stringify(cache, null, 2) + '\n', 'utf8');
                    console.log(`ok   ${group.name}${info.confident ? '' : ' (not confident)'}`);
                } else {
                    console.log(`cache ${group.name}`);
                }
                applyCompany(group, info, args.fields, report);
            } catch (e) {
                report.failures.push(`${group.name}: ${e.message}`);
                console.log(`FAIL ${group.name}: ${e.message}`);
            }
        }
    }
    await Promise.all(Array.from({ length: args.concurrency }, worker));
}

// ---------- 応募日 ----------

// 同じ学生×同じ企業は1つの応募回とみなし、応募日が空のものに「いちばん古い日付」を入れる。
// 応募日が明記された entry があればその最古の日付、なければ最古の実施日を使う。
function fillApplicationDates(items, report) {
    const groups = new Map();
    for (const { entry } of items) {
        const company = trimOrNull(entry?.company?.nameOfficial);
        if (!company) continue;
        const student = trimOrNull(entry?.student?.displayName) ?? '';
        const key = `${normalizeName(student)}|${normalizeName(company)}`;
        if (!groups.has(key)) groups.set(key, { student, company, entries: [] });
        groups.get(key).entries.push(entry);
    }
    for (const g of groups.values()) {
        const explicit = g.entries.map((e) => normDate(e.round?.applicationDate)).filter(Boolean);
        const conducted = g.entries
            .flatMap((e) => (Array.isArray(e.records) ? e.records : []))
            .map((r) => normDate(r?.conductedOn))
            .filter(Boolean);
        const pool = explicit.length ? explicit : conducted;
        if (!pool.length) continue;
        const target = pool.reduce((a, b) => (a < b ? a : b));
        let filled = 0;
        for (const e of g.entries) {
            if (normDate(e.round?.applicationDate)) continue;
            e.round = { ...(e.round ?? {}), applicationDate: target };
            addFill(e, 'round.applicationDate', null, target);
            filled += 1;
        }
        if (filled) {
            report.rounds.push({
                student: g.student || '（学生名なし）',
                company: g.company,
                date: target,
                basis: explicit.length ? '同じ応募に明記されていた応募日' : '最初の活動記録の実施日',
                entries: filled,
            });
        }
    }
}

// ---------- レポート ----------

function renderReport(report) {
    const out = ['# enrich report', ''];
    out.push(`## 応募日を補った応募回 (${report.rounds.length})`, '');
    for (const r of report.rounds) {
        out.push(`- ${r.student} / ${r.company}: ${r.date}（${r.basis}、${r.entries} entry）`);
    }
    out.push('', `## 企業情報を補った企業 (${report.companies.length})`, '');
    for (const c of report.companies) {
        out.push(`### ${c.name}`);
        for (const l of c.lines) out.push(`- ${l}`);
        if (c.note) out.push(`- 根拠: ${c.note}`);
        for (const s of c.sources) out.push(`- 出典: ${s.title ?? ''} ${s.uri}`);
        out.push('');
    }
    out.push(`## 要確認 (${report.unresolved.length})`, '');
    for (const u of report.unresolved) out.push(`- ${u}`);
    out.push('', `## 失敗 (${report.failures.length})`, '');
    for (const f of report.failures) out.push(`- ${f}`);
    return out.join('\n') + '\n';
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const files = await listJson(args.input);
    if (!files.length) throw new Error('No .json files found.');

    // 全ファイルを読み、entry を横断して扱う（同じ企業・同じ学生が複数ファイルに分かれているため）。
    const loaded = [];
    const items = [];
    for (const file of files) {
        const json = JSON.parse(await readFile(file, 'utf8'));
        const entries = Array.isArray(json.entries) ? json.entries : json.company ? [json] : [];
        loaded.push({ file, json });
        for (const entry of entries) items.push({ file, entry });
    }
    console.log(`${files.length} file(s), ${items.length} entries`);

    const dataDir = path.dirname(path.resolve(args.output));
    const report = { rounds: [], companies: [], unresolved: [], failures: [] };

    // 企業の正式名称が決まってから、同じ企業の記録をまとめて応募日を決める。
    if (args.company) {
        await enrichCompanies(items, args, report, path.join(dataDir, 'company-cache.json'));
    }
    fillApplicationDates(items, report);

    await mkdir(args.output, { recursive: true });
    for (const { file, json } of loaded) {
        const rel = path.relative(args.input, file);
        const dest = path.join(args.output, rel);
        await mkdir(path.dirname(dest), { recursive: true });
        await writeFile(dest, JSON.stringify(json, null, 2) + '\n', 'utf8');
    }
    await writeFile(path.join(dataDir, 'enrich-report.md'), renderReport(report), 'utf8');

    console.log(
        `\nrounds filled ${report.rounds.length}, companies filled ${report.companies.length}, ` +
            `unresolved ${report.unresolved.length}, failed ${report.failures.length}`,
    );
    console.log(`report: ${path.join(dataDir, 'enrich-report.md')}`);
    if (report.failures.length) process.exitCode = 1;
}

main().catch((e) => {
    console.error(e.message);
    process.exit(1);
});
