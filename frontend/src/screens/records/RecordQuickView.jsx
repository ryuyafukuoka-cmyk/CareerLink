import { useEffect, useState } from 'react';
import { generatePath } from 'react-router-dom';
import { ACTIVITY_TYPE_LABELS, RECORD_STATUSES } from '@shared/definitions';
import { getRecordDetail } from '@/api/records.js';
import Badge from '@/components/Badge/Badge.jsx';
import Button from '@/components/Button/Button.jsx';
import Drawer from '@/components/Drawer/Drawer.jsx';
import EmptyState from '@/components/EmptyState/EmptyState.jsx';
import ErrorMessage from '@/components/ErrorMessage/ErrorMessage.jsx';
import Loading from '@/components/Loading/Loading.jsx';
import StatusMark from '@/components/StatusMark/StatusMark.jsx';
import TextLink from '@/components/TextLink/TextLink.jsx';
import { getMessage } from '@/messages';
import { PATHS } from '@/routes/paths.js';
import { formatDateTime } from '@/utils/date.js';
import { displayDate } from '../rounds/roundHelpers.js';
import RecordSectionsView from './RecordSectionsView.jsx';
import './RecordQuickView.css';

// Read-only quick view of one record (S-02) as a drawer over the parent page.
// overlay: the parent's useOverlay('recordQuickView'). Open it with
//   open({ recordId })                      (record list, round records, company karte)
//   open({ recordId, backTo: '/path?...' }) (search results: the full page then goes back to them)
// It calls the same API as the detail page, so drafts and hidden names are decided by the server.
// The full detail page (SC-02-02 / SC-03-03) keeps its URL; the footer links to it.
function RecordQuickView({ overlay }) {
    const recordId = overlay.params?.recordId ?? null;
    const backTo = overlay.params?.backTo ?? null;
    const [result, setResult] = useState({ key: null, data: null, error: null });
    const [reloadCount, setReloadCount] = useState(0);
    const requestKey = recordId === null ? null : `${recordId}|${reloadCount}`;
    const loading = requestKey !== null && result.key !== requestKey;

    useEffect(() => {
        if (requestKey === null) return undefined;
        let cancelled = false;
        getRecordDetail(recordId)
            .then((data) => !cancelled && setResult({ key: requestKey, data, error: null }))
            .catch((error) => !cancelled && setResult({ key: requestKey, data: null, error }));
        return () => {
            cancelled = true;
        };
        // recordId is part of requestKey.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [requestKey]);

    const { data: record, error } = loading ? { data: null, error: null } : result;
    const noRetry = error && (error.status === 404 || error.status === 403);

    // Same page as the list the person came from: search results keep their own detail path.
    const detailPath = backTo
        ? generatePath(PATHS.searchRecordDetail, { recordId })
        : recordId !== null
          ? generatePath(PATHS.recordDetail, { recordId })
          : PATHS.records;

    return (
        <Drawer
            open={overlay.isOpen}
            size="lg"
            title={record ? record.company.nameOfficial : '記録のクイックビュー'}
            onClose={() => overlay.close()}
            footer={
                <>
                    {recordId !== null && (
                        <TextLink
                            to={detailPath}
                            state={backTo ? { backTo } : undefined}
                            className="record-quick__open"
                        >
                            詳細ページを開く
                        </TextLink>
                    )}
                    <Button variant="secondary" onClick={() => overlay.close()}>
                        閉じる
                    </Button>
                </>
            }
        >
            {loading && <Loading />}
            {error && (
                <ErrorMessage
                    error={error}
                    onRetry={noRetry ? undefined : () => setReloadCount((n) => n + 1)}
                />
            )}
            {record && (
                <div className="record-quick">
                    <p className="record-quick__tags">
                        {record.status === RECORD_STATUSES.DRAFT && (
                            <StatusMark status={record.status} size="sm" />
                        )}
                        {record.activityTypes.map((type) => (
                            <Badge key={type} size="sm" tone="primary">
                                {ACTIVITY_TYPE_LABELS[type]}
                            </Badge>
                        ))}
                    </p>
                    <dl className="record-quick__facts">
                        <div>
                            <dt>実施日</dt>
                            <dd>{displayDate(record.conductedOn)}</dd>
                        </div>
                        <div>
                            <dt>卒業年度</dt>
                            <dd>{record.graduationYear ? `${record.graduationYear}年度` : '—'}</dd>
                        </div>
                        {record.posterName && (
                            <div>
                                <dt>投稿者</dt>
                                <dd>{record.posterName}</dd>
                            </div>
                        )}
                    </dl>

                    <p className="record-screen__notice-note">{getMessage('N-002')}</p>

                    <RecordSectionsView
                        activityTypes={record.activityTypes}
                        sections={record.sections}
                    />

                    <section className="record-quick__history">
                        <h3 className="record-quick__title">更新履歴</h3>
                        <dl className="record-quick__dates">
                            <dt>登録日時</dt>
                            <dd>{formatDateTime(record.createdAt)}</dd>
                            <dt>最終更新日時</dt>
                            <dd>{formatDateTime(record.lastUpdatedAt)}</dd>
                            {record.lastEditorName && (
                                <>
                                    <dt>最終更新者</dt>
                                    <dd>{record.lastEditorName}</dd>
                                </>
                            )}
                        </dl>
                        {record.history.length === 0 ? (
                            <EmptyState message={getMessage('N-006')} />
                        ) : (
                            <ul className="timeline">
                                {record.history.map((item) => (
                                    <li key={item.editedAt}>
                                        {formatDateTime(item.editedAt)}
                                        {item.editorName && ` ${item.editorName}`}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>
                </div>
            )}
        </Drawer>
    );
}

export default RecordQuickView;
