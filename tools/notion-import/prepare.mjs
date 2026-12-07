#!/usr/bin/env node
// Notionエクスポート（展開済みフォルダ）を、Gemini変換用のMarkdownに整える。
// - 予定の行・テンプレート行（本文が空でタイトルが「用件」など）を除外
// - ファイル名を「YYYY-MM-DD_LASTNAME.md」にする（同じ人・同じ日は _2, _3 を付ける）
// - 作成者を「担当者」に整える（名字→氏名・ローマ字の対応は data/student-names.json、初回に自動作成。要確認）
// 使い方（リポジトリのルートで）:
//   node tools/notion-import/prepare.mjs --in <Notionを展開したフォルダ> --out tools/notion-import/data/md
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

function parseArgs(argv) {
    const args = { input: null, output: null, names: null };
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === '--in') args.input = argv[(i += 1)];
        else if (argv[i] === '--out') args.output = argv[(i += 1)];
        else if (argv[i] === '--names') args.names = argv[(i += 1)];
        else throw new Error(`Unknown argument: ${argv[i]}`);
    }
    if (!args.input || !args.output) throw new Error('Usage: prepare.mjs --in <dir> --out <dir>');
    args.names ??= path.join(path.dirname(args.output), 'student-names.json');
    return args;
}

async function listMd(dir) {
    const out = [];
    for (const name of (await readdir(dir)).sort()) {
        const p = path.join(dir, name);
        if ((await stat(p)).isDirectory()) out.push(...(await listMd(p)));
        else if (/\.md$/i.test(name)) out.push(p);
    }
    return out;
}

function parse(text) {
    const lines = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
    let title = '';
    let i = 0;
    if (/^#\s+/.test(lines[0] ?? '')) title = lines[i++].replace(/^#\s+/, '').trim();
    while (i < lines.length && lines[i].trim() === '') i += 1;
    const props = {};
    while (i < lines.length && /^[^\s:：#][^:：]{0,15}[:：]/.test(lines[i])) {
        const m = lines[i].match(/^([^:：]+)[:：]\s*(.*)$/);
        props[m[1].trim()] = m[2].trim();
        i += 1;
    }
    return { title, props, body: lines.slice(i).join('\n').trim() };
}

const norm = (s) => s.replace(/[\s\u3000]/g, '');

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const rows = [];
    for (const file of await listMd(args.input)) {
        const { title, props, body } = parse(await readFile(file, 'utf8'));
        if (!props['日付'] && !props['進捗状況'] && !props['状態']) {
            console.log(`skip (not an activity row): ${path.basename(file).slice(0, 40)}`);
            continue;
        }
        rows.push({ file, title, props, body });
    }

    // 名字（タイトルの【】）→ 氏名
    const bySurname = new Map();
    for (const r of rows) {
        r.surname = r.title.match(/^【\s*(.+?)\s*】/)?.[1] ?? '';
        const name = (r.props['作成者'] ?? '').trim();
        if (!bySurname.has(r.surname)) bySurname.set(r.surname, new Map());
        if (name) bySurname.get(r.surname).set(name, (bySurname.get(r.surname).get(name) ?? 0) + 1);
    }
    // 名字 → { name: 氏名, romaji: ファイル名用のローマ字 }。初回に自動作成し、足りない項目だけ補う。
    let raw = {};
    let changed = false;
    let text = null;
    try {
        text = await readFile(args.names, 'utf8');
    } catch (e) {
        if (e.code !== 'ENOENT') throw e;
        changed = true;
    }
    if (text !== null) {
        try {
            raw = JSON.parse(text.replace(/^\uFEFF/, ''));
        } catch (e) {
            throw new Error(`${args.names} を読み込めません（JSONの書式エラー）。上書きしないので、修正してから再実行してください: ${e.message}`);
        }
    }
    const isLatin = (s) => /^[A-Za-z\s.'-]+$/.test(s.trim());
    // ファイル名用: 名字のローマ字だけを使う（"Wayne Gonzaga" / "Wayne-Gonzaga" / "WayneGonzaga" → "Gonzaga"）
    const lastName = (s) =>
        s
            .replace(/([a-z])([A-Z])/g, '$1 $2')
            .split(/[\s-]+/)
            .filter(Boolean)
            .pop() ?? '';
    const names = { ...raw }; // 既存の項目は消さない・書き換えない
    for (const [sur, counts] of bySurname) {
        let v = names[sur];
        if (v === undefined) {
            const cands = [...counts.entries()].sort((x, y) => y[1] - x[1]);
            const withSur = cands.find(([n]) => norm(n).includes(sur));
            v = { name: withSur?.[0] ?? cands[0]?.[0] ?? sur, romaji: '' };
            changed = true;
            console.log(`new student added to names file: ${sur}`);
        } else if (typeof v === 'string') {
            v = { name: v, romaji: '' };
            changed = true;
        } else if (v.romaji === undefined) {
            v = { ...v, romaji: isLatin(v.name) ? lastName(v.name) : '' };
            changed = true;
        }
        names[sur] = v;
    }
    if (changed) {
        await mkdir(path.dirname(args.names), { recursive: true });
        await writeFile(args.names, JSON.stringify(names, null, 2) + '\n', 'utf8');
        console.log(`wrote ${args.names} — name と romaji（名字のローマ字のみ。例: "Fukuoka"）を確認・修正して、再実行してください`);
    }

    const ymd = (s) => {
        const m = (s ?? '').match(/(\d{4})\s*[年/.-]\s*(\d{1,2})\s*[月/.-]\s*(\d{1,2})/);
        return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : 'nodate';
    };

    await mkdir(args.output, { recursive: true });
    let written = 0;
    let skippedPlanned = 0;
    const warnings = [];
    const used = new Set();
    const fallback = new Map();
    for (const r of rows) {
        const state = r.props['進捗状況'] ?? r.props['状態'] ?? '';
        if (state === '予定') {
            skippedPlanned += 1;
            continue;
        }
        const entry = names[r.surname];
        const student = entry?.name ?? (r.props['作成者'] || r.surname);
        if (!r.surname) warnings.push(`no 【名字】 in title: ${r.title}`);
        else if (norm(student) === r.surname) warnings.push(`surname only (no full name): ${r.surname}`);
        let romaji = entry?.romaji;
        if (!romaji) {
            romaji = r.surname || 'UNKNOWN';
            warnings.push(`no romaji for ${r.surname || '(none)'} → file names use "${romaji}"`);
        }
        const company = r.props['訪問企業'] ?? r.props['企業'] ?? '';
        const head = [
            `名前: ${r.title}`,
            `担当者: ${student}`,
            `日付: ${r.props['日付'] ?? ''}`,
            `種別: ${r.props['種別'] ?? ''}`,
            `企業: ${company}`,
            `状態: ${state}`,
        ].join('\n');
        const slug = lastName(romaji).toUpperCase();
        const base = `${ymd(r.props['日付'])}_${slug}`;
        let name = base;
        for (let n = 2; used.has(name); n += 1) name = `${base}_${n}`;
        used.add(name);
        await writeFile(path.join(args.output, `${name}.md`), `${head}\n\n${r.body}\n`, 'utf8');
        written += 1;
    }
    console.log(`rows ${rows.length}, written ${written}, skipped 予定 ${skippedPlanned}`);
    for (const w of [...new Set(warnings)]) console.log(`warn: ${w}`);
}

main().catch((e) => {
    console.error(e.message);
    process.exit(1);
});
