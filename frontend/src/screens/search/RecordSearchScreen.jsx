import { useEffect, useId, useState } from 'react';
import {
    ChevronDown,
    ClipboardList,
    Ellipsis,
    MessagesSquare,
    Presentation,
    Search,
    SlidersHorizontal,
    X,
} from 'lucide-react';
import { generatePath, useLocation, useSearchParams } from 'react-router-dom';
import {
    ACTIVITY_TYPE_LABELS,
    ACTIVITY_TYPE_ORDER,
    MATCH_MODES,
    getRegionName,
} from '@shared/definitions';
import { listCompanyOptions } from '@/api/companies.js';
import { listGraduationYears, searchActivityRecords } from '@/api/search.js';
import AnimatedNumber from '@/components/AnimatedNumber/AnimatedNumber.jsx';
import ActivityTypeBadges from '../records/ActivityTypeBadges.jsx';
import Button from '@/components/Button/Button.jsx';
import DatePicker from '@/components/DatePicker/DatePicker.jsx';
import EmptyState from '@/components/EmptyState/EmptyState.jsx';
import ErrorMessage from '@/components/ErrorMessage/ErrorMessage.jsx';
import FormField from '@/components/FormField/FormField.jsx';
import InputGroup from '@/components/InputGroup/InputGroup.jsx';
import Loading from '@/components/Loading/Loading.jsx';
import Pagination from '@/components/Pagination/Pagination.jsx';
import RegionSelect from '@/components/RegionSelect/RegionSelect.jsx';
import Select from '@/components/Select/Select.jsx';
import TextInput from '@/components/TextInput/TextInput.jsx';
import TextLink from '@/components/TextLink/TextLink.jsx';
import { useOverlay } from '@/hooks/useOverlay.js';
import { getMessage } from '@/messages';
import { PATHS } from '@/routes/paths.js';
import QuickViewButton from '../records/QuickViewButton.jsx';
import RecordQuickView from '../records/RecordQuickView.jsx';
import { displayDate } from '../rounds/roundHelpers.js';
import {
    EMPTY_CONDITIONS,
    conditionsFromParams,
    paramsFromConditions,
    validateConditions,
} from './searchConditions.js';
import './RecordSearch.css';

const MATCH_MODE_OPTIONS = [
    { value: MATCH_MODES.PARTIAL, label: '部分一致' },
    { value: MATCH_MODES.EXACT, label: '単語完全一致' },
];

const TYPE_ICONS = {
    interview: MessagesSquare,
    exam: ClipboardList,
    briefing: Presentation,
    other: Ellipsis,
};

const FIELD_LABELS = { conductedFrom: '開始日', conductedTo: '終了日' };

const splitList = (text) => (text ? text.split(',').filter(Boolean) : []);

// Applied conditions as removable chips. `keys` are the query params a chip clears;
// `value` (when set) removes just that one value from a list param.
function buildChips(params) {
    const chips = [];
    const add = (id, label, keys, value) => chips.push({ id, label, keys, value });
    if (params.get('companyName'))
        add('company', `企業「${params.get('companyName')}」`, ['companyName']);
    if (params.get('graduationYear'))
        add('year', `${params.get('graduationYear')}年度`, ['graduationYear']);
    splitList(params.get('activityTypes')).forEach((type) =>
        add(`type-${type}`, ACTIVITY_TYPE_LABELS[type] ?? type, ['activityTypes'], type),
    );
    const from = params.get('conductedFrom');
    const to = params.get('conductedTo');
    if (from || to)
        add('period', `${from || '…'} 〜 ${to || '…'}`, ['conductedFrom', 'conductedTo']);
    splitList(params.get('prefectures')).forEach((id) =>
        add(`region-${id}`, getRegionName(id), ['prefectures'], id),
    );
    if (params.get('keyword')) {
        const mode = params.get('matchMode') === 'exact' ? '（単語完全一致）' : '';
        add('keyword', `「${params.get('keyword')}」${mode}`, ['keyword', 'matchMode']);
    }
    return chips;
}

// How many of the "detailed conditions" (everything except the keyword) are set.
function countDetailed(values) {
    return [
        values.companyName.trim(),
        values.graduationYear,
        values.activityTypes.length > 0,
        values.conductedFrom.trim() || values.conductedTo.trim(),
        values.regions.length > 0,
    ].filter(Boolean).length;
}

// SC-03-01 / SC-03-02 Past-record search, on one page. With no condition it lists every
// completed record, newest first. The keyword bar is always visible; "詳細条件" opens the other
// conditions. The searched conditions and the page live in the URL, so going to a record and
// coming back keeps them. Different conditions are ANDed; several values of one are ORed.
function RecordSearchScreen() {
    const { pathname, search } = useLocation();
    const [searchParams, setSearchParams] = useSearchParams();
    const quickView = useOverlay('recordQuickView');
    const panelId = useId();

    // Form values follow the URL: when the URL changes (search, chip, back button) they reset to it.
    const [draft, setDraft] = useState(() => ({
        search,
        values: conditionsFromParams(searchParams),
    }));
    if (draft.search !== search) {
        setDraft({ search, values: conditionsFromParams(searchParams) });
    }
    const values = draft.values;
    const [errors, setErrors] = useState({});
    const [detailOpen, setDetailOpen] = useState(
        () => countDetailed(conditionsFromParams(searchParams)) > 0,
    );
    const [companyOptions, setCompanyOptions] = useState([]);
    const [years, setYears] = useState([]);

    const [reloadCount, setReloadCount] = useState(0);
    const [result, setResult] = useState({ key: null, data: null, error: null });
    const requestKey = `${search}|${reloadCount}`;

    // Suggestions and year list. Failing here only loses the suggestions: the form still works.
    useEffect(() => {
        let cancelled = false;
        listCompanyOptions()
            .then((data) => !cancelled && setCompanyOptions(data))
            .catch(() => {});
        listGraduationYears()
            .then((data) => !cancelled && setYears(data))
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        let cancelled = false;
        // The names in the URL are the S-01 query names, so they are sent as they are.
        searchActivityRecords(Object.fromEntries(new URLSearchParams(search)))
            .then((data) => !cancelled && setResult({ key: requestKey, data, error: null }))
            .catch((error) => !cancelled && setResult({ key: requestKey, data: null, error }));
        return () => {
            cancelled = true;
        };
    }, [search, requestKey]);

    const set = (name, value) =>
        setDraft((current) => ({ ...current, values: { ...current.values, [name]: value } }));

    function toggleType(type) {
        set(
            'activityTypes',
            values.activityTypes.includes(type)
                ? values.activityTypes.filter((t) => t !== type)
                : ACTIVITY_TYPE_ORDER.filter((t) => t === type || values.activityTypes.includes(t)),
        );
    }

    function errorText(field) {
        const messageId = errors[field];
        return messageId ? getMessage(messageId, { 項目名: FIELD_LABELS[field] }) : undefined;
    }

    function handleSubmit(event) {
        event.preventDefault();
        const found = validateConditions(values);
        setErrors(found);
        if (Object.keys(found).length > 0) {
            setDetailOpen(true); // the date errors are inside the panel
            return;
        }
        // A new search starts at page 1 (the page is not part of the conditions).
        setSearchParams(paramsFromConditions(values));
    }

    function handleClear() {
        setDraft((current) => ({ ...current, values: { ...EMPTY_CONDITIONS } }));
        setErrors({});
        setSearchParams({}); // back to "all records"
    }

    function handlePageChange(nextPage) {
        const params = Object.fromEntries(searchParams);
        params.page = String(nextPage);
        setSearchParams(params);
    }

    // Removing a chip searches again right away; the page goes back to 1.
    function removeChip(chip) {
        const params = new URLSearchParams(searchParams);
        params.delete('page');
        if (chip.value !== undefined) {
            const rest = splitList(params.get(chip.keys[0])).filter((v) => v !== chip.value);
            if (rest.length > 0) params.set(chip.keys[0], rest.join(','));
            else params.delete(chip.keys[0]);
        } else {
            chip.keys.forEach((key) => params.delete(key));
        }
        setSearchParams(params);
    }

    const chips = buildChips(searchParams);
    const detailCount = countDetailed(values);
    const yearOptions = years.map((year) => ({ value: String(year), label: `${year}年度` }));
    const loading = result.key !== requestKey;
    const { data, error } = loading ? { data: null, error: null } : result;

    return (
        <main className="record-search">
            <header className="record-search__header">
                <h1>過去情報検索</h1>
                <p className="record-search__lead">
                    公開済みの活動記録を新しい順に表示します。条件は複数組み合わせられ、すべてに当てはまる記録が表示されます。
                </p>
            </header>

            <form className="record-search__form" onSubmit={handleSubmit} noValidate>
                <div className="record-search__bar">
                    <InputGroup
                        className="record-search__bar-input"
                        start={<Search size={16} aria-hidden="true" />}
                    >
                        <TextInput
                            aria-label="キーワード"
                            placeholder="キーワードで探す（質問・回答・試験内容・所感）"
                            value={values.keyword}
                            onChange={(event) => set('keyword', event.target.value)}
                        />
                    </InputGroup>
                    <Button type="submit">検索</Button>
                    <button
                        type="button"
                        className="record-search__toggle"
                        aria-expanded={detailOpen}
                        aria-controls={panelId}
                        onClick={() => setDetailOpen((open) => !open)}
                    >
                        <SlidersHorizontal size={16} aria-hidden="true" />
                        詳細条件
                        {detailCount > 0 && (
                            <span className="record-search__toggle-count">{detailCount}</span>
                        )}
                        <ChevronDown size={16} aria-hidden="true" />
                    </button>
                </div>
                <p className="record-search__bar-hint">
                    空白で区切ると、すべてを含む記録を表示します。
                </p>

                <div className="record-search__collapse" data-open={detailOpen}>
                    <div id={panelId} className="record-search__collapse-inner">
                        <div className="record-search__detail">
                            <div className="record-search__grid">
                                <FormField
                                    label="企業名"
                                    hint="正式名称・カタカナの一部で検索できます。"
                                >
                                    <InputGroup start={<Search size={16} aria-hidden="true" />}>
                                        <TextInput
                                            list="record-search-companies"
                                            value={values.companyName}
                                            onChange={(event) =>
                                                set('companyName', event.target.value)
                                            }
                                        />
                                    </InputGroup>
                                    <datalist id="record-search-companies">
                                        {companyOptions.map((option) => (
                                            <option
                                                key={option.companyId}
                                                value={option.nameOfficial}
                                            />
                                        ))}
                                    </datalist>
                                </FormField>
                                <FormField label="卒業年度" hint="記録した学生の卒業年度です。">
                                    <Select
                                        options={yearOptions}
                                        placeholder="指定しない"
                                        value={values.graduationYear}
                                        onChange={(event) =>
                                            set('graduationYear', event.target.value)
                                        }
                                    />
                                </FormField>
                                <FormField
                                    label="実施日（開始）"
                                    error={errorText('conductedFrom')}
                                >
                                    <DatePicker
                                        value={values.conductedFrom}
                                        max={values.conductedTo || undefined}
                                        onChange={(value) => set('conductedFrom', value)}
                                    />
                                </FormField>
                                <FormField label="実施日（終了）" error={errorText('conductedTo')}>
                                    <DatePicker
                                        value={values.conductedTo}
                                        min={values.conductedFrom || undefined}
                                        onChange={(value) => set('conductedTo', value)}
                                    />
                                </FormField>
                            </div>

                            <FormField
                                group
                                label="活動種別"
                                hint="複数選択した場合は、いずれかに当てはまる記録を表示します。"
                            >
                                <div className="record-search__tiles">
                                    {ACTIVITY_TYPE_ORDER.map((type) => {
                                        const Icon = TYPE_ICONS[type];
                                        return (
                                            <button
                                                key={type}
                                                type="button"
                                                className="record-search__tile"
                                                aria-pressed={values.activityTypes.includes(type)}
                                                onClick={() => toggleType(type)}
                                            >
                                                <Icon size={22} aria-hidden="true" />
                                                {ACTIVITY_TYPE_LABELS[type]}
                                            </button>
                                        );
                                    })}
                                </div>
                            </FormField>

                            <FormField
                                group
                                label="勤務地"
                                hint="複数選択した場合は、いずれかに当てはまる企業の記録を表示します。"
                            >
                                <RegionSelect
                                    value={values.regions}
                                    onChange={(next) => set('regions', next)}
                                />
                            </FormField>

                            <FormField label="キーワードの一致方法">
                                <Select
                                    options={MATCH_MODE_OPTIONS}
                                    value={values.matchMode}
                                    onChange={(event) => set('matchMode', event.target.value)}
                                />
                            </FormField>

                            <div className="record-search__actions">
                                <Button type="submit">
                                    <Search size={18} aria-hidden="true" />
                                    検索
                                </Button>
                                <Button variant="secondary" onClick={handleClear}>
                                    条件をクリア
                                </Button>
                            </div>
                        </div>
                    </div>
                </div>
            </form>

            {(data || chips.length > 0) && (
                <div className="record-search__summary">
                    {data && (
                        <p className="record-search__count" role="status">
                            <AnimatedNumber
                                className="record-search__count-value"
                                value={data.totalCount}
                            />
                            件
                        </p>
                    )}
                    {chips.length > 0 && (
                        <ul className="record-search__chips" aria-label="検索中の条件">
                            {chips.map((chip) => (
                                <li key={chip.id}>
                                    <button
                                        type="button"
                                        className="record-search__chip"
                                        onClick={() => removeChip(chip)}
                                        aria-label={`${chip.label}の条件を外す`}
                                    >
                                        {chip.label}
                                        <X size={14} aria-hidden="true" />
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}

            {loading && <Loading />}
            {error && (
                <ErrorMessage
                    error={error}
                    onRetry={error.status === 400 ? undefined : () => setReloadCount((n) => n + 1)}
                />
            )}
            {data && data.items.length === 0 && <EmptyState message={getMessage('N-003')} />}
            {data && data.items.length > 0 && (
                <>
                    <ul className="record-search__items">
                        {data.items.map((item) => (
                            <li key={item.recordId} className="record-search__item">
                                <TextLink
                                    className="record-search__link"
                                    to={generatePath(PATHS.searchRecordDetail, {
                                        recordId: item.recordId,
                                    })}
                                    state={{ backTo: `${pathname}${search}` }}
                                >
                                    {item.companyName}
                                </TextLink>
                                <ul className="record-search__types" aria-label="活動種別">
                                    {item.activityTypes.map((type) => (
                                        <li key={type} className="record-search__type">
                                            <ActivityTypeBadges
                                                activityTypes={[type]}
                                                otherActivityName={item.otherActivityName}
                                            />
                                        </li>
                                    ))}
                                </ul>
                                <span className="record-search__meta">
                                    {displayDate(item.conductedOn)}
                                </span>
                                <span className="record-search__meta">
                                    {item.graduationYear}年度
                                </span>
                                <QuickViewButton
                                    label={`${item.companyName}の記録をクイックビューで開く`}
                                    onClick={() =>
                                        quickView.open({
                                            recordId: item.recordId,
                                            backTo: `${pathname}${search}`,
                                        })
                                    }
                                />
                            </li>
                        ))}
                    </ul>
                    <Pagination
                        page={data.page}
                        totalCount={data.totalCount}
                        pageSize={data.pageSize}
                        onPageChange={handlePageChange}
                    />
                </>
            )}
            <RecordQuickView overlay={quickView} />
        </main>
    );
}

export default RecordSearchScreen;
