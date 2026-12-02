#!/usr/bin/env node
// NotionのMarkdownをGemini APIでCareerLink取り込み用JSONに変換する（1ファイルにつき1リクエスト）。
// 使い方（リポジトリのルートで）:
//   $env:GEMINI_API_KEY = "..."
//   node tools/notion-import/convert.mjs --model <モデル名> --in tools/notion-import/data/md --out tools/notion-import/data/json
// オプション: --concurrency 3（同時リクエスト数）, --force（変換済みも上書き）
// 変換済みのJSONは飛ばすので、途中で止まっても再実行できる。
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
    const args = { model: null, input: null, output: null, concurrency: 3, force: false };
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        if (a === '--model') args.model = argv[(i += 1)];
        else if (a === '--in') args.input = argv[(i += 1)];
        else if (a === '--out') args.output = argv[(i += 1)];
        else if (a === '--concurrency') args.concurrency = Math.max(1, Number(argv[(i += 1)]) || 1);
        else if (a === '--force') args.force = true;
        else throw new Error(`Unknown argument: ${a}`);
    }
    if (!args.model || !args.input || !args.output) {
        throw new Error('Usage: convert.mjs --model <name> --in <dir> --out <dir>');
    }
    return args;
}

async function listMarkdown(dir) {
    const out = [];
    for (const name of (await readdir(dir)).sort()) {
        const p = path.join(dir, name);
        if ((await stat(p)).isDirectory()) out.push(...(await listMarkdown(p)));
        else if (/\.(md|markdown)$/i.test(name)) out.push(p);
    }
    return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callGemini({ apiKey, model, systemPrompt, schema, markdown }) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const body = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: markdown }] }],
        generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            responseJsonSchema: schema,
        },
    };
    for (let attempt = 1; attempt <= 4; attempt += 1) {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
            body: JSON.stringify(body),
        });
        if (res.ok) {
            const json = await res.json();
            const cand = json.candidates?.[0];
            const text = (cand?.content?.parts ?? []).map((p) => p.text ?? '').join('');
            if (!text) throw new Error(`empty response (finishReason=${cand?.finishReason})`);
            if (cand.finishReason && cand.finishReason !== 'STOP') {
                throw new Error(`finishReason=${cand.finishReason}（長すぎる場合はMarkdownを分割する）`);
            }
            return JSON.parse(text);
        }
        const retryable = res.status === 429 || res.status >= 500;
        const detail = (await res.text()).slice(0, 300);
        if (!retryable || attempt === 4) throw new Error(`HTTP ${res.status}: ${detail}`);
        await sleep(2000 * 2 ** (attempt - 1));
    }
    throw new Error('unreachable');
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('Set GEMINI_API_KEY.');

    const systemPrompt = await readFile(path.join(here, 'gemini-prompt.md'), 'utf8');
    const schema = JSON.parse(await readFile(path.join(here, 'import.schema.json'), 'utf8'));
    delete schema.$schema;

    await mkdir(args.output, { recursive: true });
    const files = await listMarkdown(args.input);
    console.log(`${files.length} markdown file(s), model=${args.model}`);

    let next = 0;
    const failures = [];
    let done = 0;
    let skipped = 0;

    async function worker() {
        while (next < files.length) {
            const file = files[next++];
            const rel = path.relative(args.input, file);
            const outFile = path.join(args.output, rel.split(path.sep).join('__') + '.json');
            if (!args.force && (await stat(outFile).catch(() => null))) {
                skipped += 1;
                continue;
            }
            try {
                const markdown = await readFile(file, 'utf8');
                const result = await callGemini({
                    apiKey,
                    model: args.model,
                    systemPrompt,
                    schema,
                    markdown,
                });
                for (const entry of result.entries ?? []) entry.source = rel;
                await writeFile(outFile, JSON.stringify(result, null, 2) + '\n', 'utf8');
                done += 1;
                console.log(`ok   ${rel} (${result.entries?.length ?? 0} entries)`);
            } catch (e) {
                failures.push(`${rel}: ${e.message}`);
                console.log(`FAIL ${rel}: ${e.message}`);
            }
        }
    }

    await Promise.all(Array.from({ length: args.concurrency }, worker));
    console.log(`\nconverted ${done}, skipped ${skipped}, failed ${failures.length}`);
    if (failures.length) process.exitCode = 1;
}

main().catch((e) => {
    console.error(e.message);
    process.exit(1);
});
