// Small, dependency-free Markdown parser for record text (Notion-style).
// It returns a plain node tree; components/Markdown renders it as React elements, so no HTML
// string is ever built and raw HTML typed by a user is shown as text (safe by construction).
//
// Supported: headings (#), paragraphs, single line breaks kept, bullet / numbered / task lists
// (nested by indent), quotes (>), fenced code (```), horizontal rule, tables (GFM), and inline
// **bold**, *italic* / _italic_, ~~strike~~, `code`, [text](url) and bare http(s) links.

const SAFE_URL = /^(https?:|mailto:)/i;
const FENCE = /^\s*(```|~~~)/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

const INLINE =
    /`([^`\n]+)`|\*\*(?=\S)([\s\S]+?)\*\*|~~(?=\S)([\s\S]+?)~~|\[([^\]\n]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>()]+)|(?<![\w*])\*(?=[^\s*])([^*\n]+?)\*(?![\w*])|(?<!\w)_(?=[^\s_])([^_\n]+?)_(?!\w)/g;

const indentOf = (text) => text.replace(/\t/g, '    ').length;

function pushText(nodes, value) {
    value.split('\n').forEach((part, index) => {
        if (index > 0) nodes.push({ type: 'br' });
        if (part) nodes.push({ type: 'text', value: part });
    });
}

export function parseInline(source) {
    const nodes = [];
    let last = 0;
    for (const match of source.matchAll(INLINE)) {
        if (match.index > last) pushText(nodes, source.slice(last, match.index));
        const [, code, bold, strike, linkText, linkUrl, bareUrl, em, underscoreEm] = match;
        if (code !== undefined) nodes.push({ type: 'code', value: code });
        else if (bold !== undefined) nodes.push({ type: 'strong', children: parseInline(bold) });
        else if (strike !== undefined) nodes.push({ type: 'del', children: parseInline(strike) });
        else if (linkText !== undefined) {
            if (SAFE_URL.test(linkUrl))
                nodes.push({ type: 'link', href: linkUrl, children: parseInline(linkText) });
            else pushText(nodes, match[0]);
        } else if (bareUrl !== undefined) {
            // Trailing punctuation belongs to the sentence, not to the address.
            const href = bareUrl.replace(/[.,;:!?。、）」』]+$/, '');
            nodes.push({ type: 'link', href, children: [{ type: 'text', value: href }] });
            if (href.length < bareUrl.length) pushText(nodes, bareUrl.slice(href.length));
        } else {
            const inner = em ?? underscoreEm;
            nodes.push({ type: 'em', children: parseInline(inner) });
        }
        last = match.index + match[0].length;
    }
    if (last < source.length) pushText(nodes, source.slice(last));
    return nodes;
}

function splitRow(line) {
    let row = line.trim();
    if (row.startsWith('|')) row = row.slice(1);
    if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
    return row.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim());
}

function parseList(lines, start) {
    const first = lines[start].match(ITEM);
    const indent = indentOf(first[1]);
    const ordered = /\d/.test(first[2]);
    const items = [];
    let i = start;
    while (i < lines.length) {
        // One blank line between items is allowed when the list goes on.
        let j = i;
        while (j < lines.length && lines[j].trim() === '') j += 1;
        const m = j < lines.length ? lines[j].match(ITEM) : null;
        if (!m || (j > i && j - i > 1)) break;
        const itemIndent = indentOf(m[1]);
        if (itemIndent < indent) break;
        if (itemIndent > indent) {
            if (items.length === 0) break;
            const nested = parseList(lines, j);
            items[items.length - 1].children.push(nested.node);
            i = nested.next;
            continue;
        }
        if (/\d/.test(m[2]) !== ordered) break;
        const task = m[3].match(/^\[( |x|X)\]\s+(.*)$/);
        items.push({
            checked: task ? task[1] !== ' ' : null,
            inline: parseInline(task ? task[2] : m[3]),
            children: [],
        });
        i = j + 1;
    }
    return { node: { type: 'list', ordered, items }, next: i };
}

const startsBlock = (line, next) =>
    FENCE.test(line) ||
    HEADING.test(line) ||
    HR.test(line) ||
    QUOTE.test(line) ||
    ITEM.test(line) ||
    (line.includes('|') && next !== undefined && TABLE_SEPARATOR.test(next));

export function parseBlocks(source) {
    const lines = String(source ?? '')
        .replace(/\r\n?/g, '\n')
        .split('\n');
    const blocks = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        if (line.trim() === '') {
            i += 1;
        } else if (FENCE.test(line)) {
            const fence = line.match(FENCE)[1];
            const body = [];
            i += 1;
            while (i < lines.length && !lines[i].trim().startsWith(fence)) {
                body.push(lines[i]);
                i += 1;
            }
            i += 1; // closing fence (or end of text)
            blocks.push({ type: 'code', value: body.join('\n') });
        } else if (HEADING.test(line)) {
            const [, hashes, text] = line.match(HEADING);
            blocks.push({ type: 'heading', level: hashes.length, children: parseInline(text) });
            i += 1;
        } else if (HR.test(line)) {
            blocks.push({ type: 'hr' });
            i += 1;
        } else if (QUOTE.test(line)) {
            const body = [];
            while (i < lines.length && QUOTE.test(lines[i])) {
                body.push(lines[i].match(QUOTE)[1]);
                i += 1;
            }
            blocks.push({ type: 'quote', children: parseBlocks(body.join('\n')) });
        } else if (ITEM.test(line)) {
            const list = parseList(lines, i);
            blocks.push(list.node);
            i = list.next;
        } else if (line.includes('|') && TABLE_SEPARATOR.test(lines[i + 1] ?? '')) {
            const head = splitRow(line).map(parseInline);
            const rows = [];
            i += 2;
            while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
                rows.push(splitRow(lines[i]).map(parseInline));
                i += 1;
            }
            blocks.push({ type: 'table', head, rows });
        } else {
            const body = [line];
            i += 1;
            while (
                i < lines.length &&
                lines[i].trim() !== '' &&
                !startsBlock(lines[i], lines[i + 1])
            ) {
                body.push(lines[i]);
                i += 1;
            }
            blocks.push({ type: 'paragraph', children: parseInline(body.join('\n')) });
        }
    }
    return blocks;
}
