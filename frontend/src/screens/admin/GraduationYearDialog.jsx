import { useEffect, useId, useState } from 'react';
import { updateGraduationYear } from '@/api/users.js';
import ErrorMessage from '@/components/ErrorMessage/ErrorMessage.jsx';
import FormField from '@/components/FormField/FormField.jsx';
import TextInput from '@/components/TextInput/TextInput.jsx';
import { getErrorMessage, getMessage } from '@/messages';
import RoundDialog, { useLatestClose } from '@/screens/rounds/RoundDialog.jsx';
import './AdminScreens.css';

const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

// Accept full-width digits too (０-９ -> 0-9).
const toHalfWidth = (text) =>
    text.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

// An integer from 2000 to 2100, or null.
function parseYear(text) {
    const value = toHalfWidth(text.trim());
    if (!/^\d+$/.test(value)) return null;
    const year = Number(value);
    return year >= MIN_YEAR && year <= MAX_YEAR ? year : null;
}

function GraduationYearForm({ id, user, onSaved, onStatusChange }) {
    const [initialText] = useState(() => (user.graduationYear ? String(user.graduationYear) : ''));
    const [text, setText] = useState(initialText);
    const [fieldError, setFieldError] = useState('');
    const [formError, setFormError] = useState(null);
    const [saving, setSaving] = useState(false);

    const dirty = text !== initialText;
    useEffect(() => {
        onStatusChange({ dirty, saving, blocked: false });
    }, [dirty, saving, onStatusChange]);

    async function handleSubmit(event) {
        event.preventDefault();
        if (saving) return;
        setFormError(null);

        const year = parseYear(text);
        if (year === null) {
            setFieldError(getMessage('E-209'));
            return;
        }
        setFieldError('');

        setSaving(true);
        try {
            onSaved(await updateGraduationYear(user.userId, year));
        } catch (caught) {
            if (caught.fieldErrors?.year) setFieldError(getMessage(caught.fieldErrors.year));
            else setFormError(getErrorMessage(caught));
            setSaving(false);
        }
    }

    return (
        <form id={id} className="admin-screen__form" onSubmit={handleSubmit} noValidate>
            <p className="admin-screen__lead">{user.displayName}さん</p>
            {formError && <ErrorMessage message={formError} />}
            <FormField
                label="卒業年度"
                required
                error={fieldError}
                hint={`西暦${MIN_YEAR}〜${MAX_YEAR}の整数で入力してください。変更は年度別の表示・検索にも反映されます。`}
            >
                <TextInput
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={8}
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                />
            </FormField>
        </form>
    );
}

// SC-06-05 Change a student's graduation year (instructors and admins) as a hover UI over the
// user detail. The year is used by search and the karte. A successful save closes it with the user.
function GraduationYearDialog({ overlay, user }) {
    const formId = useId();
    const closeRef = useLatestClose(overlay);
    const [status, setStatus] = useState({ dirty: false, saving: false, blocked: false });

    return (
        <RoundDialog
            overlay={overlay}
            title="卒業年度の変更"
            size="sm"
            formId={formId}
            status={status}
            submitLabel="保存"
        >
            <GraduationYearForm
                id={formId}
                user={user}
                onSaved={(saved) => closeRef.current(saved)}
                onStatusChange={setStatus}
            />
        </RoundDialog>
    );
}

export default GraduationYearDialog;
