import { useEffect, useState } from 'react';
import {
    canonicalOperationType,
    LOG_TARGET_TYPE_LABELS,
    OPERATION_RESULT_LABELS,
    OPERATION_TYPE_LABELS,
} from '@shared/definitions';
import { getOperationLog } from '@/api/operationLogs.js';
import Badge from '@/components/Badge/Badge.jsx';
import Button from '@/components/Button/Button.jsx';
import Dialog from '@/components/Dialog/Dialog.jsx';
import ErrorMessage from '@/components/ErrorMessage/ErrorMessage.jsx';
import Loading from '@/components/Loading/Loading.jsx';
import { formatDateTime } from '@/utils/date.js';
import './AdminScreens.css';

// SC-06-04 Operation log detail (L-02) as a read-only hover UI over the log list.
// overlay: the parent's useOverlay('logDetail'). Open it with open({ logId }).
// The log never holds record bodies, so only who / when / what / target / result is shown.
function OperationLogDialog({ overlay }) {
    const logId = overlay.params?.logId ?? null;
    const [result, setResult] = useState({ key: null, data: null, error: null });
    const [reloadCount, setReloadCount] = useState(0);
    const requestKey = logId === null ? null : `${logId}|${reloadCount}`;
    const loading = requestKey !== null && result.key !== requestKey;

    useEffect(() => {
        if (requestKey === null) return undefined;
        let cancelled = false;
        getOperationLog(logId)
            .then((data) => !cancelled && setResult({ key: requestKey, data, error: null }))
            .catch((error) => !cancelled && setResult({ key: requestKey, data: null, error }));
        return () => {
            cancelled = true;
        };
        // logId is part of requestKey.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [requestKey]);

    const { data, error } = loading ? { data: null, error: null } : result;

    return (
        <Dialog
            open={overlay.isOpen}
            size="sm"
            title="操作履歴の詳細"
            onClose={() => overlay.close()}
            footer={
                <Button variant="secondary" onClick={() => overlay.close()}>
                    閉じる
                </Button>
            }
        >
            {loading && <Loading />}
            {error && <ErrorMessage error={error} onRetry={() => setReloadCount((n) => n + 1)} />}
            {data && (
                <dl className="admin-screen__info">
                    <dt>日時</dt>
                    <dd className="admin-screen__time">{formatDateTime(data.operatedAt)}</dd>
                    <dt>操作者</dt>
                    <dd>{data.operatorName || '—'}</dd>
                    <dt>操作種別</dt>
                    <dd>
                        {OPERATION_TYPE_LABELS[canonicalOperationType(data.operationType)] ??
                            data.operationType}
                    </dd>
                    <dt>対象種別</dt>
                    <dd>{LOG_TARGET_TYPE_LABELS[data.targetType] ?? data.targetType}</dd>
                    <dt>対象ID</dt>
                    <dd>{data.targetId || '—'}</dd>
                    <dt>結果</dt>
                    <dd>
                        <Badge size="sm" tone={data.result === 'success' ? 'success' : 'danger'}>
                            {OPERATION_RESULT_LABELS[data.result] ?? data.result}
                        </Badge>
                    </dd>
                </dl>
            )}
        </Dialog>
    );
}

export default OperationLogDialog;
