// Notion由来のJSON（tools/notion-import/import.schema.json の形式）を、開発用MariaDBへ直接取り込む。
// 使い方（Windows PowerShell、backend フォルダで）:
//   node --env-file-if-exists=.env scripts/import-json.js <ファイルまたはフォルダ> [--dry-run]
//        [--default-student "名前"] [--default-year 2027]
// 値が分かる項目だけを入れる。分からない項目は NULL のままにし、置き場のない情報は既存の自由記述欄へ「【備考】」付きで追記する。
// 必須項目が揃わない活動記録は下書き（draft）として保存する。企業・学生・応募回・活動記録は再実行しても重複しない。
'use strict';

const { readFileSync, readdirSync, statSync } = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');

const ISSUER = 'notion-import';
const TYPE_ID = { interview: 1, exam: 2, briefing: 3, other: 4 };
const STAGE_ID = { considering: 1, inProgress: 2, declined: 3, rejected: 4, offered: 5 };
const STUDENT_ROLE_ID = 1;
const OTHER_CATEGORY_NAME = 'その他';

function parseArgs(argv) {
    const args = { target: null, dryRun: false, defaultStudent: '取込ユーザー', defaultYear: null };
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        if (a === '--dry-run') args.dryRun = true;
        else if (a === '--default-student') args.defaultStudent = String(argv[(i += 1)] ?? '');
        else if (a === '--default-year') args.defaultYear = Number(argv[(i += 1)]);
        else if (!a.startsWith('--') && !args.target) args.target = a;
        else throw new Error(`Unknown argument: ${a}`);
    }
    if (!args.target) throw new Error('Usage: import-json.js <file|dir> [--dry-run]');
    return args;
}

function trimOrNull(v) {
    if (typeof v !== 'string') return null;
    const t = v.trim();
    return t === '' ? null : t;
}

function intOrNull(v, max) {
    return Number.isInteger(v) && v >= 0 && v <= max ? v : null;
}

// 'YYYY/MM/DD'（または YYYY-MM-DD）を実在する日付として検証し、'YYYY-MM-DD' を返す。
function toDate(v) {
    const t = trimOrNull(v);
    if (!t) return null;
    const m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(t);
    if (!m) return null;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
        return null;
    }
    return `${m[1]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function normalizeName(s) {
    return String(s).normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

function appendNote(text, note) {
    const n = trimOrNull(note);
    if (!n) return text;
    return text ? `${text}\n\n【備考】${n}` : `【備考】${n}`;
}

function collectFiles(target) {
    const st = statSync(target);
    if (st.isFile()) return [target];
    const out = [];
    for (const name of readdirSync(target).sort()) {
        const p = path.join(target, name);
        if (statSync(p).isDirectory()) out.push(...collectFiles(p));
        else if (name.toLowerCase().endsWith('.json')) out.push(p);
    }
    return out;
}

function loadEntries(file) {
    const json = JSON.parse(readFileSync(file, 'utf8'));
    if (Array.isArray(json.entries)) return json.entries;
    if (json.company) return [json];
    return [];
}

// 活動種別ごとの記入完了条件（アプリの必須項目に合わせる）。満たさなければ下書きにする。
function isComplete(rec, sections) {
    if (!rec.conductedOn) return false;
    const filled = (v) => v !== null && v !== undefined && v !== '';
    for (const type of rec.types) {
        const s = sections[type];
        if (type === 'interview') {
            if (
                !filled(s.durationMinutes) ||
                !filled(s.interviewFormat) ||
                !filled(s.interviewerCount) ||
                !filled(s.impression) ||
                s.questions.length === 0 ||
                s.questions.some((q) => !filled(q.content))
            )
                return false;
        } else if (type === 'exam') {
            if (
                !filled(s.nameFormat) ||
                !filled(s.durationMinutes) ||
                !filled(s.content) ||
                !filled(s.impression)
            )
                return false;
        } else if (type === 'briefing') {
            if (!filled(s.impression)) return false;
        } else if (!filled(s.activityName) || !filled(s.content) || !filled(s.impressionAdvice)) {
            return false;
        }
    }
    return true;
}

function normalizeSections(rawRecord, stageKey, categoryIds, warn) {
    const raw =
        rawRecord.sections && typeof rawRecord.sections === 'object' ? rawRecord.sections : {};
    const typeSet = new Set(
        (Array.isArray(rawRecord.activityTypes) ? rawRecord.activityTypes : []).filter(
            (t) => TYPE_ID[t],
        ),
    );
    for (const t of Object.keys(raw)) if (TYPE_ID[t] && raw[t]) typeSet.add(t);
    const types = [...typeSet].sort((a, b) => TYPE_ID[a] - TYPE_ID[b]);

    const sections = {};
    for (const type of types) {
        const s = raw[type] && typeof raw[type] === 'object' ? raw[type] : {};
        if (type === 'interview') {
            const questions = (Array.isArray(s.questions) ? s.questions : [])
                .map((q) => ({
                    categoryId: categoryIds.get(trimOrNull(q?.category)) ?? null,
                    content: trimOrNull(q?.content),
                    answer: trimOrNull(q?.answer),
                    followUps: (Array.isArray(q?.followUps) ? q.followUps : [])
                        .map(trimOrNull)
                        .filter(Boolean),
                }))
                .filter((q) => q.content || q.answer);
            // カテゴリは「未応募・検討中」以外では下書きでも必須。不明なら「その他」にする。
            for (const q of questions) {
                if (q.categoryId === null && stageKey !== 'considering') {
                    q.categoryId = categoryIds.get(OTHER_CATEGORY_NAME) ?? null;
                }
            }
            sections.interview = {
                durationMinutes: intOrNull(s.durationMinutes, 65535),
                interviewFormat: trimOrNull(s.interviewFormat),
                interviewerCount: intOrNull(s.interviewerCount, 255),
                questions,
                impression: trimOrNull(s.impression),
                caution: trimOrNull(s.caution),
                adviceToJuniors: trimOrNull(s.adviceToJuniors),
            };
        } else if (type === 'exam') {
            sections.exam = {
                nameFormat: trimOrNull(s.nameFormat),
                durationMinutes: intOrNull(s.durationMinutes, 65535),
                content: trimOrNull(s.content),
                difficulty: trimOrNull(s.difficulty),
                preparation: trimOrNull(s.preparation),
                impression: trimOrNull(s.impression),
                caution: trimOrNull(s.caution),
            };
        } else if (type === 'briefing') {
            sections.briefing = {
                impression: trimOrNull(s.impression),
                newInfo: trimOrNull(s.newInfo),
                keyPoints: trimOrNull(s.keyPoints),
                qa: trimOrNull(s.qa),
            };
        } else {
            sections.other = {
                activityName: trimOrNull(s.activityName),
                content: trimOrNull(s.content),
                impressionAdvice: trimOrNull(s.impressionAdvice),
                keyPoints: trimOrNull(s.keyPoints),
            };
        }
    }

    // 置き場のない記録単位の情報は、最初の種別の自由記述欄へ追記する。
    const remarks = trimOrNull(rawRecord.remarks);
    if (remarks) {
        if (types.length === 0) {
            warn('活動種別が不明な記録の remarks を破棄した');
        } else {
            const first = types[0];
            const s = sections[first];
            if (first === 'interview' || first === 'exam')
                s.caution = appendNote(s.caution, remarks);
            else s.keyPoints = appendNote(s.keyPoints, remarks);
        }
    }
    return { types, sections };
}

async function insertRecord(conn, ctx, applicationId, userId, rec, stats) {
    const typeKey = rec.types.map((t) => TYPE_ID[t]).join(',');
    const [dup] = await conn.query(
        `SELECT a.activity_id FROM activities a
         WHERE a.application_id = ? AND a.activity_date <=> ?
           AND (SELECT GROUP_CONCAT(d.activity_type_id ORDER BY d.activity_type_id)
                  FROM activity_details d WHERE d.activity_id = a.activity_id) = ?
         LIMIT 1`,
        [applicationId, rec.conductedOn, typeKey],
    );
    if (dup.length) {
        stats.recordsSkipped += 1;
        return;
    }

    const complete = isComplete(rec, rec.sections);
    const [act] = await conn.query(
        `INSERT INTO activities (application_id, created_by, activity_date, record_status, updated_by)
         VALUES (?, ?, ?, ?, ?)`,
        [applicationId, userId, rec.conductedOn, complete ? 1 : 0, userId],
    );
    const activityId = act.insertId;

    for (const type of rec.types) {
        const [det] = await conn.query(
            'INSERT INTO activity_details (activity_id, activity_type_id) VALUES (?, ?)',
            [activityId, TYPE_ID[type]],
        );
        const detailId = det.insertId;
        const s = rec.sections[type];
        if (type === 'interview') {
            const [iv] = await conn.query(
                `INSERT INTO interviews (activity_detail_id, duration_minutes, interview_format,
                        interviewer_count, impressions, cautions, advice)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                    detailId,
                    s.durationMinutes,
                    s.interviewFormat,
                    s.interviewerCount,
                    s.impression,
                    s.caution,
                    s.adviceToJuniors,
                ],
            );
            for (const [i, q] of s.questions.entries()) {
                await conn.query(
                    `INSERT INTO interview_questions (interview_id, question_category_id,
                            question_text, answer_text, follow_up_questions, display_order)
                     VALUES (?, ?, ?, ?, ?, ?)`,
                    [
                        iv.insertId,
                        q.categoryId,
                        q.content,
                        q.answer,
                        q.followUps.length ? JSON.stringify(q.followUps) : null,
                        i + 1,
                    ],
                );
            }
        } else if (type === 'exam') {
            await conn.query(
                `INSERT INTO exams (activity_detail_id, exam_name_format, duration_minutes,
                        exam_content, difficulty, preparation, impressions, cautions)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    detailId,
                    s.nameFormat,
                    s.durationMinutes,
                    s.content,
                    s.difficulty,
                    s.preparation,
                    s.impression,
                    s.caution,
                ],
            );
        } else if (type === 'briefing') {
            await conn.query(
                `INSERT INTO briefings (activity_detail_id, learned_info, key_points,
                        questions_answers, impressions)
                 VALUES (?, ?, ?, ?, ?)`,
                [detailId, s.newInfo, s.keyPoints, s.qa, s.impression],
            );
        } else {
            await conn.query(
                `INSERT INTO other_activities (activity_detail_id, activity_name, activity_content,
                        key_points, impressions_advice)
                 VALUES (?, ?, ?, ?, ?)`,
                [detailId, s.activityName, s.content, s.keyPoints, s.impressionAdvice],
            );
        }
    }
    if (complete) stats.recordsCompleted += 1;
    else stats.recordsDraft += 1;
}

async function importEntry(conn, ctx, entry, label, stats) {
    const warn = (msg) => ctx.warnings.push(`${label}: ${msg}`);
    const notes = [];

    const nameOfficial = trimOrNull(entry?.company?.nameOfficial);
    if (!nameOfficial) {
        warn('company.nameOfficial がないため、この entry を飛ばした');
        stats.entriesSkipped += 1;
        return;
    }

    // 学生（取り込み専用の認証元で作成。ADログインでは使えない）
    const studentName = trimOrNull(entry?.student?.displayName) ?? ctx.args.defaultStudent;
    let year = entry?.student?.graduationYear ?? ctx.args.defaultYear;
    year = Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : null;
    const subject = `student:${normalizeName(studentName)}:${year ?? ''}`;
    const [u] = await conn.query(
        'SELECT users_id FROM user_auth WHERE auth_issuer = ? AND auth_subject = ?',
        [ISSUER, subject],
    );
    let userId;
    if (u.length) {
        userId = u[0].users_id;
    } else {
        const [r] = await conn.query(
            'INSERT INTO users (users_name, graduation_year, active) VALUES (?, ?, 1)',
            [studentName.slice(0, 100), year],
        );
        userId = r.insertId;
        await conn.query(
            'INSERT INTO user_auth (users_id, auth_issuer, auth_subject) VALUES (?, ?, ?)',
            [userId, ISSUER, subject],
        );
        await conn.query('INSERT INTO user_roles (users_id, role_id) VALUES (?, ?)', [
            userId,
            STUDENT_ROLE_ID,
        ]);
        stats.users += 1;
    }

    // 企業（正式名称を正規化して既存と照合）
    const [companyRows] = await conn.query('SELECT company_id, company_name FROM companies');
    const key = normalizeName(nameOfficial);
    // enrich.mjs が正式名称へ置き換えた場合、元の呼び名（aliases）でも既存企業と照合する。
    const aliasKeys = new Set(
        (Array.isArray(entry.company.aliases) ? entry.company.aliases : [])
            .map((a) => (typeof a === 'string' ? normalizeName(a) : ''))
            .filter(Boolean),
    );
    const found =
        companyRows.find((c) => normalizeName(c.company_name) === key) ??
        companyRows.find((c) => aliasKeys.has(normalizeName(c.company_name)));
    let companyId;
    const website = trimOrNull(entry.company.websiteUrl);
    if (found) {
        companyId = found.company_id;
    } else {
        const kana = trimOrNull(entry.company.nameKatakana);
        if (!kana) warn(`${nameOfficial}: カタカナ名が不明のため正式名称で仮置き（要修正）`);
        const [r] = await conn.query(
            `INSERT INTO companies (company_name, company_name_kana, website_url, created_by, updated_by)
             VALUES (?, ?, ?, ?, ?)`,
            [
                nameOfficial.slice(0, 255),
                (kana ?? nameOfficial).slice(0, 255),
                website && /^https?:\/\//i.test(website) ? website.slice(0, 2048) : null,
                userId,
                userId,
            ],
        );
        companyId = r.insertId;
        stats.companies += 1;
    }
    const locations = Array.isArray(entry.company.prefectures) ? entry.company.prefectures : [];
    const unknownPrefs = [];
    for (const raw of locations) {
        const n = trimOrNull(raw);
        if (!n) continue;
        const id = [n, `${n}県`, `${n}府`, `${n}都`, `${n}道`]
            .map((v) => ctx.prefIds.get(v))
            .find((v) => v !== undefined);
        if (id === undefined) unknownPrefs.push(n);
        else {
            await conn.query(
                'INSERT IGNORE INTO company_locations (company_id, prefecture_id) VALUES (?, ?)',
                [companyId, id],
            );
        }
    }
    if (unknownPrefs.length) notes.push(`勤務地（照合できず）: ${unknownPrefs.join('、')}`);

    // 応募回
    const rawStage = entry?.round?.stage;
    const stageKey = STAGE_ID[rawStage] ? rawStage : 'considering';
    const applicationDate = toDate(entry?.round?.applicationDate);
    if (stageKey !== 'considering' && !applicationDate) {
        warn(`${nameOfficial}: 選考段階が ${stageKey} だが応募日が不明（アプリ上は編集時に必須）`);
    }
    const pageNote = trimOrNull(entry.unmapped);
    if (pageNote) notes.push(pageNote);
    let statusNote = trimOrNull(entry?.round?.statusNote);
    for (const n of notes) statusNote = appendNote(statusNote, n);

    const [roundRows] = await conn.query(
        `SELECT application_id FROM applications
         WHERE owner_id = ? AND company_id = ? AND application_date <=> ? LIMIT 1`,
        [userId, companyId, applicationDate],
    );
    let applicationId;
    if (roundRows.length) {
        applicationId = roundRows[0].application_id;
    } else {
        const [r] = await conn.query(
            `INSERT INTO applications (owner_id, company_id, application_date,
                    selection_status_id, selection_notes, updated_by)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [userId, companyId, applicationDate, STAGE_ID[stageKey], statusNote, userId],
        );
        applicationId = r.insertId;
        stats.rounds += 1;
    }

    // 活動記録
    const records = Array.isArray(entry.records) ? entry.records : [];
    for (const raw of records) {
        const { types, sections } = normalizeSections(raw, stageKey, ctx.categoryIds, warn);
        if (types.length === 0) {
            warn(`${nameOfficial}: 活動種別が不明な記録を飛ばした`);
            stats.recordsSkipped += 1;
            continue;
        }
        const conductedOn = toDate(raw.conductedOn);
        if (trimOrNull(raw.conductedOn) && !conductedOn) {
            warn(`${nameOfficial}: 実施日 "${raw.conductedOn}" が不正のため空にした`);
        }
        await insertRecord(
            conn,
            ctx,
            applicationId,
            userId,
            { types, sections, conductedOn },
            stats,
        );
    }
    stats.entries += 1;
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const { DB_HOST, DB_PORT = '3306', DB_USER, DB_PASSWORD, DB_NAME } = process.env;
    if (!DB_HOST || !DB_USER || !DB_NAME) {
        throw new Error('Set DB_HOST, DB_USER, DB_PASSWORD, DB_NAME (backend/.env).');
    }
    // 本番のRDSへは取り込まない。
    if (/amazonaws\.com$/i.test(DB_HOST) || process.env.NODE_ENV === 'production') {
        throw new Error(`Refusing to import into ${DB_HOST}. This script is for the dev VM only.`);
    }
    console.log(
        `Target: ${DB_HOST}:${DB_PORT}/${DB_NAME}${args.dryRun ? '  (dry run, rolled back)' : ''}`,
    );

    const files = collectFiles(args.target);
    if (!files.length) throw new Error('No .json files found.');

    const conn = await mysql.createConnection({
        host: DB_HOST,
        port: Number(DB_PORT),
        user: DB_USER,
        password: DB_PASSWORD ?? '',
        database: DB_NAME,
        charset: 'utf8mb4',
        timezone: '+09:00',
        dateStrings: true,
    });

    const [prefRows] = await conn.query('SELECT prefecture_id, area_name FROM prefectures');
    const [catRows] = await conn.query(
        'SELECT question_category_id, question_category_name FROM question_categories',
    );
    const ctx = {
        args,
        warnings: [],
        prefIds: new Map(prefRows.map((r) => [r.area_name, r.prefecture_id])),
        categoryIds: new Map(
            catRows.map((r) => [r.question_category_name, r.question_category_id]),
        ),
    };
    const stats = {
        files: 0,
        entries: 0,
        entriesSkipped: 0,
        users: 0,
        companies: 0,
        rounds: 0,
        recordsCompleted: 0,
        recordsDraft: 0,
        recordsSkipped: 0,
    };
    const errors = [];

    if (args.dryRun) await conn.beginTransaction();
    try {
        for (const file of files) {
            const label = path.basename(file);
            let entries;
            try {
                entries = loadEntries(file);
            } catch (e) {
                errors.push(`${label}: JSON を読めない (${e.message})`);
                continue;
            }
            if (args.dryRun) await conn.query('SAVEPOINT import_file');
            else await conn.beginTransaction();
            try {
                for (const [i, entry] of entries.entries()) {
                    await importEntry(conn, ctx, entry, `${label}#${i + 1}`, stats);
                }
                if (!args.dryRun) await conn.commit();
                stats.files += 1;
            } catch (e) {
                if (args.dryRun) await conn.query('ROLLBACK TO SAVEPOINT import_file');
                else await conn.rollback();
                errors.push(`${label}: 取り込みに失敗し、このファイルは巻き戻した (${e.message})`);
            }
        }
    } finally {
        if (args.dryRun) await conn.rollback();
        await conn.end();
    }

    console.log('\nResult:', stats);
    if (ctx.warnings.length) {
        console.log(`\nWarnings (${ctx.warnings.length}):`);
        for (const w of ctx.warnings) console.log(' -', w);
    }
    if (errors.length) {
        console.log(`\nErrors (${errors.length}):`);
        for (const e of errors) console.log(' -', e);
        process.exitCode = 1;
    }
}

main().catch((e) => {
    console.error(e.message);
    process.exit(1);
});
