// DEV ONLY mock login. Delete on 12/21 together with components/DevRoleSwitcher
// and the mock branches in AuthProvider.jsx.
//
// The mock server picks the acting user from the `X-Mock-User` header.
// With VITE_USE_DEV_BACKEND=true (local `npm run dev` only) the same switcher talks to the real
// local backend instead, using the X-Dev-* headers of backend/authorization/devAuthenticate.js.

export const USE_MOCK_AUTH = import.meta.env.VITE_USE_MOCK_AUTH === 'true';

const USE_DEV_BACKEND = import.meta.env.DEV && import.meta.env.VITE_USE_DEV_BACKEND === 'true';

// A separate key, so a stored mock user is not restored against the real backend (and back).
const STORAGE_KEY = USE_DEV_BACKEND ? 'careerlink.devUser' : 'careerlink.mockUser';

// Keys the mock server understands (see backend/バックエンドメモ.md).
const MOCK_SERVER_OPTIONS = [
    { key: '1', label: '学生：山田 太郎（2027）' },
    { key: '2', label: '学生：佐藤 花子（2027）' },
    { key: '3', label: '学生：鈴木 一郎（2028）' },
    { key: 'new-student', label: '学生：初回ログイン（年度未設定）' },
    { key: '4', label: '学生：高橋 健（無効）' },
    { key: '5', label: '指導員：宮本' },
    { key: '6', label: '指導員：中村' },
    { key: '7', label: '管理者：管理者 太郎' },
    { key: 'ineligible', label: '利用対象外アカウント' },
];

// Real local backend. The key is the subject (X-Dev-Sub); a user is created on first login.
// Header values must be ASCII. An admin cannot be created by login: pick dev-admin once, then
// promote it in the database (docs/HANDOFF-db.md).
const DEV_BACKEND_OPTIONS = [
    { key: 'dev-student-1', group: 'student', name: 'Dev Student 1', label: '学生1（実DB）' },
    { key: 'dev-student-2', group: 'student', name: 'Dev Student 2', label: '学生2（実DB）' },
    { key: 'dev-instructor', group: 'instructor', name: 'Dev Instructor', label: '指導員（実DB）' },
    { key: 'dev-admin', group: 'instructor', name: 'Dev Admin', label: '管理者（実DB・要昇格）' },
];

export const MOCK_LOGIN_OPTIONS = USE_DEV_BACKEND ? DEV_BACKEND_OPTIONS : MOCK_SERVER_OPTIONS;

// Request headers that identify the chosen user.
export function getMockAuthHeaders(key) {
    if (!USE_DEV_BACKEND) return { 'X-Mock-User': key };
    const option = DEV_BACKEND_OPTIONS.find((item) => item.key === key);
    if (!option) return {};
    return { 'X-Dev-Sub': option.key, 'X-Dev-Groups': option.group, 'X-Dev-Name': option.name };
}

// Storage can be blocked, so every access is guarded.
export function getStoredMockUserKey() {
    try {
        return sessionStorage.getItem(STORAGE_KEY);
    } catch {
        return null;
    }
}

export function setStoredMockUserKey(key) {
    try {
        sessionStorage.setItem(STORAGE_KEY, key);
    } catch {
        // ignore: the session just will not survive a reload
    }
}

export function clearStoredMockUserKey() {
    try {
        sessionStorage.removeItem(STORAGE_KEY);
    } catch {
        // ignore
    }
}
