import { useEffect, useId, useState } from 'react';
import { ROLE_LABELS, ROLES, USER_STATUSES } from '@shared/definitions';
import { changeUserRole, listUsers } from '@/api/users.js';
import { RoleBadge } from '@/components/Badge/Badge.jsx';
import ConfirmDialog from '@/components/ConfirmDialog/ConfirmDialog.jsx';
import ErrorMessage from '@/components/ErrorMessage/ErrorMessage.jsx';
import FormField from '@/components/FormField/FormField.jsx';
import RadioGroup from '@/components/RadioGroup/RadioGroup.jsx';
import { getErrorMessage, getMessage } from '@/messages';
import RoundDialog, { useLatestClose } from '@/screens/rounds/RoundDialog.jsx';
import './AdminScreens.css';

const ROLE_OPTIONS = Object.values(ROLES).map((value) => ({ value, label: ROLE_LABELS[value] }));

function RoleForm({ id, user, onSaved, onStatusChange }) {
    const [selected, setSelected] = useState(user.role);
    const [activeAdminCount, setActiveAdminCount] = useState(null);
    const [confirm, setConfirm] = useState(null); // null (closed) or { saving, error }

    // Number of active admins, to warn before demoting the last one. Unknown (null) skips the warning.
    useEffect(() => {
        let cancelled = false;
        listUsers({ role: ROLES.ADMIN, status: USER_STATUSES.ACTIVE })
            .then((admins) => !cancelled && setActiveAdminCount(admins.length))
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, []);

    const unchanged = selected === user.role;
    const demotesLastAdmin =
        user.role === ROLES.ADMIN &&
        user.status === USER_STATUSES.ACTIVE &&
        selected !== ROLES.ADMIN &&
        activeAdminCount !== null &&
        activeAdminCount <= 1;

    const dirty = !unchanged;
    const saving = Boolean(confirm?.saving);
    const blocked = unchanged || demotesLastAdmin;
    useEffect(() => {
        onStatusChange({ dirty, saving, blocked });
    }, [dirty, saving, blocked, onStatusChange]);

    function handleSubmit(event) {
        event.preventDefault();
        if (!blocked) setConfirm({ saving: false, error: null });
    }

    async function handleConfirm() {
        setConfirm({ saving: true, error: null });
        try {
            const saved = await changeUserRole(user.userId, selected);
            setConfirm(null);
            onSaved(saved);
        } catch (caught) {
            setConfirm({ saving: false, error: caught });
        }
    }

    return (
        <>
            <form id={id} className="admin-screen__form" onSubmit={handleSubmit} noValidate>
                <p className="admin-screen__lead">{user.displayName}さん</p>
                <p className="admin-screen__badges">
                    現在のロール：
                    <RoleBadge role={user.role} />
                </p>
                <FormField group label="新しいロール">
                    <RadioGroup
                        variant="card"
                        options={ROLE_OPTIONS}
                        value={selected}
                        onChange={setSelected}
                    />
                </FormField>
                {demotesLastAdmin && <ErrorMessage message={getMessage('E-217')} />}
            </form>
            <ConfirmDialog
                open={confirm !== null}
                title="ロールの変更"
                message={getMessage('C-203', {
                    氏名: user.displayName,
                    ロール名: ROLE_LABELS[selected],
                })}
                loading={confirm?.saving}
                onConfirm={handleConfirm}
                onCancel={() => setConfirm(null)}
            >
                {confirm?.error && (
                    <ErrorMessage
                        message={
                            confirm.error.status === 409
                                ? getMessage('E-217')
                                : getErrorMessage(confirm.error)
                        }
                    />
                )}
            </ConfirmDialog>
        </>
    );
}

// SC-06-06 Change the role of another user (admin only) as a hover UI over the user detail.
// Your own role can never be changed (the opening button is hidden). The last active admin cannot
// be demoted (warning here, 409 from the API).
function RoleDialog({ overlay, user }) {
    const formId = useId();
    const closeRef = useLatestClose(overlay);
    const [status, setStatus] = useState({ dirty: false, saving: false, blocked: true });

    return (
        <RoundDialog
            overlay={overlay}
            title="ロールの変更"
            formId={formId}
            status={status}
            submitLabel="変更する"
        >
            <RoleForm
                id={formId}
                user={user}
                onSaved={(saved) => closeRef.current(saved)}
                onStatusChange={setStatus}
            />
        </RoundDialog>
    );
}

export default RoleDialog;
