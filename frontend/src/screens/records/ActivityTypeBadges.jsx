import { Fragment } from 'react';
import { ACTIVITY_TYPE_LABELS } from '@shared/definitions';
import Badge from '@/components/Badge/Badge.jsx';

// The activity type tags of one record. For その他 the activity name the student typed
// (sections.other.activityName) follows as a lighter custom tag, so the kind of activity
// is visible without opening the section.
// activityTypes: ['interview', ...]. The name comes from `sections` (record detail) or from
// `otherActivityName` (list APIs).
function ActivityTypeBadges({
    activityTypes,
    sections,
    otherActivityName,
    tone = 'primary',
    size = 'sm',
}) {
    const customName = String(otherActivityName ?? sections?.other?.activityName ?? '').trim();
    return activityTypes.map((type) => (
        <Fragment key={type}>
            <Badge size={size} tone={tone}>
                {ACTIVITY_TYPE_LABELS[type]}
            </Badge>
            {type === 'other' && customName && (
                <Badge size={size} tone={tone} subtle>
                    {customName}
                </Badge>
            )}
        </Fragment>
    ));
}

export default ActivityTypeBadges;
