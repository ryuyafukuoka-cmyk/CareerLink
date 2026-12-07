// リポジトリに MariaDB の接続プールとトランザクション処理を提供する。
// SQLはリポジトリに置き、どこまでを1トランザクションにするかはサービスが決める（詳細設計の層のルール）。
const { readFileSync } = require('node:fs');
const mysql = require('mysql2/promise');
const { config } = require('../common/config');

let pool = null;

// 接続プールは初回利用時に作成し、同じ Lambda 実行環境で再利用する。

function getPool() {
    if (!pool) {
        // AWS Lambda の実行環境かどうかを判定する。
        const isLambda = Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);
        const caFile = process.env.DB_SSL_CA_FILE;

        // AWS Lambda では TLS 暗号化接続を必須とする。
        if (isLambda && !caFile) {
            throw new Error('AWS Lambda環境ではDB_SSL_CA_FILEの設定が必須です。');
        }

        pool = mysql.createPool({
            host: config.db.host,
            port: config.db.port,
            user: config.db.user,
            password: config.db.password,
            database: config.db.database,
            ssl: caFile
                ? {
                      ca: readFileSync(caFile, 'utf8'),
                      rejectUnauthorized: true,
                      verifyIdentity: true,
                  }
                : undefined,
            connectionLimit: config.db.connectionLimit,
            charset: 'utf8mb4',
            timezone: '+09:00',
            // 大きなIDとDATETIME(6)の精度を保つ。
            dateStrings: true,
            namedPlaceholders: false,
        });
    }
    return pool;
}

// SQLとパラメーターを分けて渡す。executor があればトランザクション接続を、省略時はプールを使う。
async function query(sql, params = [], executor = getPool()) {
    const [rows] = await executor.query(sql, params);
    return rows;
}

// fn(conn) を1トランザクションで実行する。成功時はコミットし、例外時はロールバックして再送出する。
async function withTransaction(fn) {
    const conn = await getPool().getConnection();
    try {
        await conn.beginTransaction();
        const result = await fn(conn);
        await conn.commit();
        return result;
    } catch (err) {
        try {
            await conn.rollback();
        } catch (rollbackErr) {
            console.error('Rollback failed:', rollbackErr);
        }
        throw err;
    } finally {
        conn.release();
    }
}

// MariaDB のキー重複エラー（エラー番号1062）。
function isDuplicateEntry(err) {
    return err?.code === 'ER_DUP_ENTRY' || err?.errno === 1062;
}

module.exports = { getPool, query, withTransaction, isDuplicateEntry };
