import { useEffect, useState } from 'react';
import { generatePath } from 'react-router-dom';
import { getRegionName } from '@shared/definitions';
import { getCompanyKarte } from '@/api/karte.js';
import Badge from '@/components/Badge/Badge.jsx';
import Button from '@/components/Button/Button.jsx';
import Drawer from '@/components/Drawer/Drawer.jsx';
import EmptyState from '@/components/EmptyState/EmptyState.jsx';
import ErrorMessage from '@/components/ErrorMessage/ErrorMessage.jsx';
import ExternalLink from '@/components/ExternalLink/ExternalLink.jsx';
import Loading from '@/components/Loading/Loading.jsx';
import TextLink from '@/components/TextLink/TextLink.jsx';
import { getMessage } from '@/messages';
import { PATHS } from '@/routes/paths.js';
import ActivityTypeBadges from '../records/ActivityTypeBadges.jsx';
import { displayDate } from '../rounds/roundHelpers.js';
import './CompanyQuickView.css';

const isHttpUrl = (url) => /^https?:\/\//i.test(url);

// Read-only quick view of one company as a drawer over the company list.
// overlay: the parent's useOverlay('companyQuickView'). Open it with open({ companyId }).
// One call (K-01) gives both the company and its past records.
function CompanyQuickView({ overlay }) {
    const companyId = overlay.params?.companyId ?? null;
    const [result, setResult] = useState({ key: null, data: null, error: null });
    const [reloadCount, setReloadCount] = useState(0);
    const requestKey = companyId === null ? null : `${companyId}|${reloadCount}`;
    const loading = requestKey !== null && result.key !== requestKey;

    useEffect(() => {
        if (requestKey === null) return undefined;
        let cancelled = false;
        getCompanyKarte(companyId, {})
            .then((data) => !cancelled && setResult({ key: requestKey, data, error: null }))
            .catch((error) => !cancelled && setResult({ key: requestKey, data: null, error }));
        return () => {
            cancelled = true;
        };
        // companyId is part of requestKey.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [requestKey]);

    const { data, error } = loading ? { data: null, error: null } : result;
    const company = data?.company;

    return (
        <Drawer
            open={overlay.isOpen}
            size="md"
            title={company ? company.nameOfficial : '企業のクイックビュー'}
            onClose={() => overlay.close()}
            footer={
                <>
                    {companyId !== null && (
                        <TextLink
                            to={generatePath(PATHS.companyDetail, { companyId })}
                            className="company-quick__open"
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
                    onRetry={error.status === 404 ? undefined : () => setReloadCount((n) => n + 1)}
                />
            )}
            {company && (
                <div className="company-quick">
                    <p className="company-quick__kana">{company.nameKatakana}</p>
                    <dl className="company-quick__facts">
                        <dt>勤務地</dt>
                        <dd>
                            <ul className="company-quick__tags">
                                {company.prefectures.map((id) => (
                                    <li key={id}>
                                        <Badge size="sm">{getRegionName(id)}</Badge>
                                    </li>
                                ))}
                            </ul>
                        </dd>
                        <dt>公式サイト</dt>
                        <dd>
                            {company.websiteUrl && isHttpUrl(company.websiteUrl) ? (
                                <ExternalLink href={company.websiteUrl} />
                            ) : (
                                'なし'
                            )}
                        </dd>
                    </dl>

                    <h3 className="company-quick__title">過去の活動記録</h3>
                    {data.years.length === 0 ? (
                        <EmptyState message={getMessage('N-005')} />
                    ) : (
                        data.years.map((group) => (
                            <section key={group.graduationYear}>
                                <h4 className="company-quick__year">{group.graduationYear}年度</h4>
                                <ul className="company-quick__records">
                                    {group.records.map((record) => (
                                        <li key={record.recordId}>
                                            <TextLink
                                                to={generatePath(PATHS.recordDetail, {
                                                    recordId: record.recordId,
                                                })}
                                            >
                                                {displayDate(record.conductedOn)}
                                            </TextLink>
                                            <span className="company-quick__tags">
                                                <ActivityTypeBadges
                                                    activityTypes={record.activityTypes}
                                                    otherActivityName={record.otherActivityName}
                                                    tone="neutral"
                                                />
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        ))
                    )}
                </div>
            )}
        </Drawer>
    );
}

export default CompanyQuickView;
