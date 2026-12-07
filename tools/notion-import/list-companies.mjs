#!/usr/bin/env node
// JSONフォルダ内の企業を重複なしで一覧にし、GeminiのWeb画面に貼り付けるテキストを作る（APIは使わない）。
// 使い方（リポジトリのルートで）:
//   node tools/notion-import/list-companies.mjs
// オプション: --in <dir>（既定 tools/notion-import/data/json）, --out <file>（既定 tools/notion-import/data/company-list.txt）
// 出力ファイルの中身を丸ごとGeminiの画面（検索を使えるもの）に貼り付ける。学生名や面接内容は含まない。
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
    const args = {
        input: path.join(here, 'data', 'json'),
        output: path.join(here, 'data', 'company-list.txt'),
    };
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        if (a === '--in') args.input = argv[(i += 1)];
        else if (a === '--out') args.output = argv[(i += 1)];
        else throw new Error(`Unknown argument: ${a}`);
    }
    return args;
}

function trimOrNull(v) {
    if (typeof v !== 'string') return null;
    const t = v.trim();
    return t === '' ? null : t;
}

function normalizeName(s) {
    return String(s).normalize('NFKC').replace(/\s+/g, '').toLowerCase();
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

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const files = await listJson(args.input);
    if (!files.length) throw new Error(`No .json files found in ${args.input}`);

    const companies = new Map();
    for (const file of files) {
        const json = JSON.parse(await readFile(file, 'utf8'));
        const entries = Array.isArray(json.entries) ? json.entries : json.company ? [json] : [];
        for (const entry of entries) {
            const name = trimOrNull(entry?.company?.nameOfficial);
            if (!name) continue;
            const key = normalizeName(name);
            if (!companies.has(key)) {
                companies.set(key, {
                    name,
                    locations: new Set(),
                    sites: new Set(),
                    notes: [],
                    kana: false,
                });
            }
            const c = companies.get(key);
            for (const p of entry.company.prefectures ?? []) c.locations.add(p);
            if (trimOrNull(entry.company.websiteUrl)) c.sites.add(entry.company.websiteUrl);
            if (trimOrNull(entry.company.nameKatakana)) c.kana = true;
            if (trimOrNull(entry.unmapped)) c.notes.push(entry.unmapped.trim());
        }
    }
    const list = [...companies.values()].sort((a, b) => a.name.localeCompare(b.name, 'ja'));

    const rules = await readFile(path.join(here, 'company-prompt.md'), 'utf8');
    const lines = [];
    lines.push(rules.trimEnd(), '');
    lines.push('## 今回の依頼（上の「出力」の形式の代わりにこちらを使う）', '');
    lines.push(
        '下の企業それぞれに、上のルールを適用してください。出力は次の形の1つのJSONだけにしてください。',
        '',
        '{"companies":[{"input":"入力の企業名そのまま","nameOfficial":...,"nameKatakana":...,"prefectures":[...],"websiteUrl":...,"confident":...,"note":...}]}',
        '',
        '`input` には下の企業名を一字一句そのまま入れ、企業の数と同じ件数を、同じ順で返してください。',
        '',
        `## 企業一覧（${list.length}社）`,
        '',
    );
    list.forEach((c, i) => {
        lines.push(`${i + 1}. 企業名: ${c.name}`);
        if (c.locations.size) lines.push(`   勤務地（記録にあったもの）: ${[...c.locations].join('、')}`);
        if (c.sites.size) lines.push(`   公式サイト（記録にあったもの）: ${[...c.sites].join('、')}`);
        if (c.notes.length) lines.push(`   補足メモ: ${c.notes.join(' / ').replace(/\s+/g, ' ').slice(0, 300)}`);
    });

    await writeFile(args.output, lines.join('\n') + '\n', 'utf8');
    console.log(`${files.length} file(s) → ${list.length} companies`);
    for (const c of list) console.log(` - ${c.name}`);
    console.log(`\nwritten: ${args.output}`);
}

main().catch((e) => {
    console.error(e.message);
    process.exit(1);
});
