const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { startFixture } = require('./mariadb-fixture.cjs');

let api;
before(async () => {
    api = await startFixture();
});
after(async () => {
    if (api) await api.close();
});

async function login(subject, group = 'student') {
    const headers = { 'X-Dev-Sub': subject, 'X-Dev-Groups': group };
    const { data } = await api.request('POST', '/auth/login', { headers });
    return { headers, id: data.user.userId };
}

test('学生は卒業年度を一度だけ登録でき、再ログイン時には初回登録が完了している', async () => {
    const { headers, id } = await login('graduation-year-student');

    const { data: registered } = await api.request('POST', '/users/me/graduation-year', {
        headers,
        body: { year: 2027 },
    });
    assert.equal(registered.graduationYear, 2027);

    // 別の年度で再登録しても、最初に登録した年度が残る。
    await api.request('POST', '/users/me/graduation-year', {
        headers,
        body: { year: 2028 },
        status: 409,
    });

    const { data: nextLogin } = await api.request('POST', '/auth/login', { headers });
    assert.equal(nextLogin.user.userId, id);
    assert.equal(nextLogin.user.graduationYear, 2027);
    assert.equal(nextLogin.isFirstLogin, false);
});

test('未登録の学生が初回ログイン後に本人情報を取得でき、再ログインでも同じユーザーになる', async () => {
    const headers = {
        'X-Dev-Sub': 'login-flow-student',
        'X-Dev-Groups': 'student',
    };

    // 登録前は本人情報を取得できない。
    const beforeLogin = await api.request('GET', '/users/me', { headers, status: 403 });
    assert.equal(beforeLogin.error.code, 'FORBIDDEN');

    // 初回ログインで学生として登録される。
    const { data: first } = await api.request('POST', '/auth/login', { headers });
    assert.ok(first.user.userId);
    assert.equal(first.user.role, 'student');
    assert.equal(first.user.graduationYear, null);
    assert.equal(first.isFirstLogin, true);

    // ログイン後は、同じ認証情報で本人情報を取得できる。
    const { data: me } = await api.request('GET', '/users/me', { headers });
    assert.equal(me.userId, first.user.userId);
    assert.equal(me.role, 'student');

    // 再ログインしても同じユーザーで、卒業年度の登録は引き続き必要になる。
    const { data: second } = await api.request('POST', '/auth/login', { headers });
    assert.equal(second.user.userId, first.user.userId);
    assert.equal(second.isFirstLogin, true);
});

test('対象グループに所属しない未登録ユーザーはログインできず、認証情報も登録されない', async () => {
    const subject = 'login-flow-ineligible';
    const headers = {
        'X-Dev-Sub': subject,
        'X-Dev-Groups': 'outside-group',
    };

    const { error } = await api.request('POST', '/auth/login', { headers, status: 403 });
    assert.equal(error.code, 'FORBIDDEN');
    assert.equal(error.reason, 'NOT_ELIGIBLE');

    // 拒否されたユーザーの認証情報がDBに残っていないことを確認する。
    const [rows] = await api.pool.query(
        'SELECT users_id FROM user_auth WHERE auth_issuer = ? AND auth_subject = ?',
        ['https://dev.local/careerlink', subject],
    );
    assert.equal(rows.length, 0);
});

test('long draft round-trips through MariaDB and company, round and record writes leave audit entries', async () => {
    const student = await login('long-record');
    const teacher = await login('record-reviewer', 'instructor');
    const { headers } = student;
    const companyBody = {
        nameOfficial: 'テスト株式会社',
        nameKatakana: 'テスト',
        prefectures: ['13'],
        noWebsite: true,
    };
    const { data: company } = await api.request('POST', '/companies', {
        headers,
        body: companyBody,
        status: 201,
    });
    const roundBody = {
        studentUserId: student.id,
        companyId: company.companyId,
        applicationDate: '2026/11/19',
    };
    const { data: round } = await api.request('POST', '/application-rounds', {
        headers,
        body: roundBody,
        status: 201,
    });
    await api.request('POST', '/application-rounds', { headers, body: roundBody, status: 429 });
    const other = {
        activityName: '見学',
        content: '検'.repeat(20000),
        impressionAdvice: '感'.repeat(20000),
    };
    const body = {
        companyId: company.companyId,
        applicationRoundId: round.applicationRoundId,
        activityTypes: ['other'],
        conductedOn: '2026/11/19',
        mode: 'draft',
        sections: { other },
    };
    assert.ok(Buffer.byteLength(JSON.stringify(body)) > 100 * 1024);
    const { data: draft } = await api.request('POST', '/activity-records', {
        headers,
        body,
        status: 201,
    });
    const { data: saved } = await api.request(
        'GET',
        '/activity-records/' + draft.recordId + '/edit',
        { headers },
    );
    for (const [field, value] of Object.entries(other)) {
        assert.ok(saved.sections.other[field] === value, 'Stored value differs: ' + field);
    }
    assert.equal(saved.conductedOn, body.conductedOn);

    for (const [type, target, results] of [
        ['createCompany', company.companyId, ['success']],
        ['createRound', round.applicationRoundId, ['failure', 'success']],
        ['createRecord', draft.recordId, ['success']],
    ]) {
        const { data } = await api.request(
            'GET',
            '/operation-logs?operatorUserId=' + student.id + '&operationType=' + type,
            { headers: teacher.headers },
        );
        assert.deepEqual(data.items.map((log) => log.result).sort(), results);
        assert.equal(data.items.find((log) => log.result === 'success').targetId, target);
    }
});

test('user administration logs success and failure and rolls back when a success log cannot be saved', async (t) => {
    const admin = await login('user-admin', 'instructor');
    const teacher = await login('user-teacher', 'instructor');
    const student = await login('user-student');
    // 初期管理者はAPIの外で登録する。
    await api.pool.query(
        "UPDATE user_roles SET role_id=(SELECT role_id FROM roles WHERE role_name='管理者') WHERE users_id=?",
        [admin.id],
    );
    const user = '/users/' + student.id;
    await api.request('PATCH', user + '/role', {
        headers: admin.headers,
        body: { role: 'instructor' },
    });
    await api.request('PATCH', user + '/status', {
        headers: teacher.headers,
        body: { status: 'inactive' },
        status: 403,
    });
    await api.request('PATCH', user + '/role', {
        headers: admin.headers,
        body: { role: 'student' },
    });
    await api.request('PATCH', user + '/status', {
        headers: teacher.headers,
        body: { status: 'inactive' },
    });

    await api.pool
        .query(`CREATE TRIGGER reject_test_success BEFORE INSERT ON operation_logs FOR EACH ROW
        BEGIN IF NEW.operation_result='success' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='test failure'; END IF; END`);
    try {
        const expectedError = t.mock.method(console, 'error', () => {});
        try {
            const { error } = await api.request('PATCH', user + '/status', {
                headers: teacher.headers,
                body: { status: 'active' },
                status: 500,
            });
            assert.equal(error.code, 'INTERNAL_ERROR');
        } finally {
            expectedError.mock.restore();
        }
    } finally {
        await api.pool.query('DROP TRIGGER reject_test_success');
    }
    const { data: profile } = await api.request('GET', user, { headers: admin.headers });
    assert.equal(profile.status, 'inactive');
    for (const [operator, type, results] of [
        [admin.id, 'changeRole', ['success', 'success']],
        [teacher.id, 'setStatus', ['failure', 'success', 'failure']],
    ]) {
        const { data } = await api.request(
            'GET',
            '/operation-logs?targetType=user&operationType=' + type + '&operatorUserId=' + operator,
            { headers: admin.headers },
        );
        assert.deepEqual(
            data.items.map((log) => [log.targetId, log.result]),
            results.map((result) => [student.id, result]),
        );
    }
});

test('JST date filter includes both ends of the day and finds legacy and current names across pages', async () => {
    const teacher = await login('date-reviewer', 'instructor');
    const midnight = Date.parse('2026-11-20T00:00:00+09:00') / 1000;
    for (const seconds of [-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 86399, 86400]) {
        const type = seconds % 2 === 0 ? 'createRound' : 'createApplicationRound';
        await api.pool.query(
            "INSERT INTO operation_logs (users_id,operated_at,operation_type,target_table,target_id,operation_result) VALUES (?,FROM_UNIXTIME(?),?,'applications',?,'success')",
            [teacher.id, midnight + seconds, type, seconds + 2],
        );
    }
    for (const type of ['createRound', 'createApplicationRound']) {
        const url =
            '/operation-logs?from=2026/11/20&to=2026/11/20&targetType=round&operationType=' +
            type +
            '&operatorUserId=' +
            teacher.id;
        const page1 = (await api.request('GET', url, { headers: teacher.headers })).data;
        const page2 = (await api.request('GET', url + '&page=2', { headers: teacher.headers }))
            .data;
        assert.equal(page1.totalCount, 12);
        assert.equal(page1.items.length, 10);
        assert.equal(page2.items.length, 2);
        const rows = [...page1.items, ...page2.items];
        assert.deepEqual(
            rows.map((r) => Number(r.targetId)),
            [86401, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2],
        );
        assert.equal(rows[0].operatedAt, '2026-11-20T23:59:59+09:00');
        assert.equal(rows.at(-1).operatedAt, '2026-11-20T00:00:00+09:00');
    }
});

test('利用停止した学生は本人情報を取得できず、再ログインも拒否される', async () => {
    const student = await login('inactive-student');
    const instructor = await login('inactive-student-instructor', 'instructor');

    const { data: before } = await api.request('GET', '/users/me', {
        headers: student.headers,
    });
    assert.equal(before.userId, student.id);
    assert.equal(before.status, 'active');

    const { data: updated } = await api.request('PATCH', `/users/${student.id}/status`, {
        headers: instructor.headers,
        body: { status: 'inactive' },
    });
    assert.equal(updated.status, 'inactive');

    const profile = await api.request('GET', '/users/me', {
        headers: student.headers,
        status: 403,
    });
    assert.equal(profile.error.code, 'FORBIDDEN');

    const relogin = await api.request('POST', '/auth/login', {
        headers: student.headers,
        status: 403,
    });
    assert.equal(relogin.error.code, 'FORBIDDEN');
    assert.equal(relogin.error.reason, 'ACCOUNT_INACTIVE');
});

test('未入力の感想を補うと、保存済みの下書きを同じIDで完了できる', async () => {
    const { headers, id } = await login('draft-completion-student');
    const { data: company } = await api.request('POST', '/companies', {
        headers, status: 201,
        body: {
            nameOfficial: '下書き完了テスト株式会社',
            nameKatakana: 'シタガキカンリョウテスト',
            prefectures: ['13'],
            noWebsite: true,
        },
    });
    const { data: round } = await api.request('POST', '/application-rounds', {
        headers, status: 201,
        body: {
            studentUserId: id,
            companyId: company.companyId,
            applicationDate: '2026/11/19',
        },
    });

    const original = { activityName: '職場見学', content: '設備を見学した。' };
    const input = {
        activityTypes: ['other'],
        conductedOn: '2026/11/19',
        sections: { other: original },
    };
    const { data: draft } = await api.request('POST', '/activity-records', {
        headers, status: 201,
        body: {
            ...input,
            mode: 'draft',
            companyId: company.companyId,
            applicationRoundId: round.applicationRoundId,
        },
    });
    assert.equal(draft.status, 'draft');

    const path = '/activity-records/' + draft.recordId;
    const revised = { ...original, content: '設備と作業手順を見学した。' };
    const { error } = await api.request('POST', path + '/complete', {
        headers, status: 400,
        body: { ...input, sections: { other: revised } },
    });
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.ok(error.details.some((detail) => detail.field === 'sections.other.impressionAdvice'));

    const { data: saved } = await api.request('GET', path + '/edit', { headers });
    assert.equal(saved.status, 'draft');
    assert.equal(saved.sections.other.content, original.content);

    const draftsPath = '/activity-records/drafts';
    const { data: before } = await api.request('GET', draftsPath, { headers });
    assert.ok(before.some((record) => record.recordId === draft.recordId));

    const finished = { ...revised, impressionAdvice: '事前に質問を用意するとよい。' };
    const { data: completed } = await api.request('POST', path + '/complete', {
        headers,
        body: { ...input, sections: { other: finished } },
    });
    assert.equal(completed.recordId, draft.recordId);
    assert.equal(completed.status, 'completed');

    // 完了済みの記録に別の本文を送っても、最初に確定した本文を保持する。
    const secondAttempt = { ...finished, content: '二度目の送信で変更した本文。' };
    await api.request('POST', path + '/complete', {
        headers,
        status: 409,
        body: { ...input, sections: { other: secondAttempt } },
    });

    const { data: stored } = await api.request('GET', path + '/edit', { headers });
    assert.equal(stored.status, 'completed');
    assert.equal(stored.sections.other.content, finished.content);
    assert.equal(stored.sections.other.impressionAdvice, finished.impressionAdvice);

    const { data: after } = await api.request('GET', draftsPath, { headers });
    assert.ok(!after.some((record) => record.recordId === draft.recordId));
});

test('他の学生には下書きが見えず、公開後は氏名を伏せて本文を読める', async () => {
    const author = await login('record-visibility-author');
    const reader = await login('record-visibility-reader');
    const companyName = '公開範囲確認用株式会社';

    const { data: company } = await api.request('POST', '/companies', {
        headers: author.headers,
        status: 201,
        body: {
            nameOfficial: companyName,
            nameKatakana: 'コウカイハンイカクニンヨウ',
            prefectures: ['13'],
            noWebsite: true,
        },
    });
    const { data: round } = await api.request('POST', '/application-rounds', {
        headers: author.headers,
        status: 201,
        body: {
            studentUserId: author.id,
            companyId: company.companyId,
        },
    });

    const other = {
        activityName: '職場見学',
        content: '設備の点検手順を見学した。',
        impressionAdvice: '事前に質問を用意するとよい。',
    };
    const input = {
        activityTypes: ['other'],
        conductedOn: '2026/11/19',
        sections: { other },
    };
    const { data: draft } = await api.request('POST', '/activity-records', {
        headers: author.headers,
        status: 201,
        body: {
            ...input,
            mode: 'draft',
            companyId: company.companyId,
            applicationRoundId: round.applicationRoundId,
        },
    });

    const detailPath = '/activity-records/' + draft.recordId;
    const searchPath = '/activity-records?companyName=' + encodeURIComponent(companyName);

    // 学生Bには下書きが検索結果に出ず、詳細も取得できない。
    const { data: before } = await api.request('GET', searchPath, {
        headers: reader.headers,
    });
    assert.equal(before.totalCount, 0);
    assert.deepEqual(before.items, []);

    const { error } = await api.request('GET', detailPath, {
        headers: reader.headers,
        status: 403,
    });
    assert.equal(error.code, 'FORBIDDEN');

    // 学生Aが同じ下書きを公開する。
    await api.request('POST', detailPath + '/complete', {
        headers: author.headers,
        body: input,
    });

    // 学生Bは公開済みの本文を読める。投稿者名・最終編集者名は伏せられる。
    const { data: after } = await api.request('GET', searchPath, {
        headers: reader.headers,
    });
    assert.equal(after.totalCount, 1);
    assert.deepEqual(after.items.map((item) => item.recordId), [draft.recordId]);

    const { data: detail } = await api.request('GET', detailPath, {
        headers: reader.headers,
    });
    assert.equal(detail.recordId, draft.recordId);
    assert.equal(detail.sections.other.content, other.content);
    assert.equal(detail.posterName, null);
    assert.equal(detail.lastEditorName, null);
});

test('企業の削除確認後に応募回が追加されると、古い確認では削除できず企業と応募回が残る', async () => {
    const admin = await login('company-deletion-conflict-admin', 'instructor');
    const student = await login('company-deletion-conflict-student');

    await api.pool.query(
        "UPDATE user_roles SET role_id=(SELECT role_id FROM roles WHERE role_name='管理者') WHERE users_id=?",
        [admin.id],
    );

    const { data: company } = await api.request('POST', '/companies', {
        headers: admin.headers,
        status: 201,
        body: {
            nameOfficial: '削除競合確認株式会社',
            nameKatakana: 'サクジョキョウゴウカクニン',
            prefectures: ['13'],
            noWebsite: true,
        },
    });

    // 管理者が、応募回がまだない時点の削除内容を確認する。
    const companyPath = '/companies/' + company.companyId;
    const impactPath = companyPath + '/deletion-impact';
    const { data: before } = await api.request('GET', impactPath, {
        headers: admin.headers,
    });
    assert.equal(before.applicationRoundCount, 0);

    // 確認画面を開いている間に、学生が同じ企業へ応募回を追加する。
    const { data: round } = await api.request('POST', '/application-rounds', {
        headers: student.headers,
        status: 201,
        body: {
            studentUserId: student.id,
            companyId: company.companyId,
        },
    });

    const { error } = await api.request('DELETE', companyPath, {
        headers: admin.headers,
        status: 409,
        body: {
            confirmName: company.nameOfficial,
            expectedDeletionVersion: before.deletionVersion,
        },
    });
    assert.equal(error.code, 'CONFLICT');

    // 再確認すると企業は存在し、追加された応募回が件数に反映される。
    const { data: after } = await api.request('GET', impactPath, {
        headers: admin.headers,
    });
    assert.equal(after.applicationRoundCount, 1);
    assert.notEqual(after.deletionVersion, before.deletionVersion);

    // 件数だけでなく、学生が自分の応募回を引き続き取得できることも確かめる。
    const { data: savedRound } = await api.request(
        'GET',
        '/application-rounds/' + round.applicationRoundId,
        { headers: student.headers },
    );
    assert.equal(savedRound.applicationRoundId, round.applicationRoundId);
    assert.equal(savedRound.companyId, company.companyId);
});