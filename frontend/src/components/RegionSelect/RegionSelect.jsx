import { useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { AREAS, PREFECTURES, getRegionName } from '@shared/definitions';
import Checkbox from '@/components/Checkbox/Checkbox.jsx';
import { useFormField } from '@/components/FormField/useFormField.js';
import { useAnchoredPosition } from '@/hooks/useAnchoredPosition.js';
import { useClickOutside } from '@/hooks/useClickOutside.js';
import { usePresence } from '@/hooks/usePresence.js';
import { classNames } from '@/utils/classNames.js';
import '@/styles/popover.css';
import './RegionSelect.css';

const MAX_NAMES_IN_SUMMARY = 3;

// Text on the closed box, e.g. "三重県、愛知県 ほか2件".
function summarize(value) {
    if (value.length === 0) return '選択してください';
    const names = value.slice(0, MAX_NAMES_IN_SUMMARY).map(getRegionName).join('、');
    const rest = value.length - MAX_NAMES_IN_SUMMARY;
    return rest > 0 ? `${names} ほか${rest}件` : names;
}

// Multi-select for regions: hiring areas (48-55) and prefectures (1-47) in one box.
// They are independent values: choosing an area never selects prefectures.
// The list floats over the page like the DatePicker calendar, so opening it never pushes the
// content below. It closes with 完了, Esc, a click outside, or when focus moves to another control.
// value: region IDs (string[]). onChange gets the new array, in ID order.
function RegionSelect({ value, onChange, disabled = false, className }) {
    const field = useFormField();
    const wrapperRef = useRef(null);
    const popoverRef = useRef(null);
    const triggerRef = useRef(null);
    const [open, setOpen] = useState(false);

    const { mounted, state } = usePresence(open);
    useAnchoredPosition(wrapperRef, popoverRef, mounted);
    useClickOutside(wrapperRef, () => setOpen(false), open);

    function toggle(id) {
        const next = value.includes(id) ? value.filter((v) => v !== id) : [...value, id];
        onChange(next.sort((a, b) => Number(a) - Number(b)));
    }

    function close() {
        setOpen(false);
        triggerRef.current?.focus();
    }

    function renderGroup(title, regions, titleId) {
        return (
            <div className="region-select__group" role="group" aria-labelledby={titleId}>
                <span id={titleId} className="region-select__legend">
                    {title}
                </span>
                <div className="region-select__options">
                    {regions.map((region) => (
                        <Checkbox
                            key={region.id}
                            label={region.name}
                            checked={value.includes(region.id)}
                            onChange={() => toggle(region.id)}
                        />
                    ))}
                </div>
            </div>
        );
    }

    return (
        <div
            ref={wrapperRef}
            className={classNames('region-select', className)}
            onBlur={(event) => {
                // Focus moved to another control (for example Tab). A null target is a click on
                // a non-focusable spot; useClickOutside covers that.
                if (
                    open &&
                    event.relatedTarget &&
                    !wrapperRef.current.contains(event.relatedTarget)
                ) {
                    setOpen(false);
                }
            }}
            onKeyDown={(event) => {
                if (event.key === 'Escape' && open) {
                    // Close the list only; do not close a surrounding dialog.
                    event.preventDefault();
                    event.stopPropagation();
                    close();
                }
            }}
        >
            <button
                ref={triggerRef}
                type="button"
                className={classNames(
                    'form-control',
                    'region-select__trigger',
                    field?.invalid && 'form-control--invalid',
                )}
                aria-haspopup="dialog"
                aria-expanded={open}
                aria-invalid={field?.invalid || undefined}
                aria-describedby={field?.describedBy}
                disabled={disabled}
                onClick={() => setOpen((current) => !current)}
            >
                <span className="region-select__text" data-empty={value.length === 0 || undefined}>
                    {summarize(value)}
                </span>
                <ChevronDown size={16} aria-hidden="true" />
            </button>

            {mounted && (
                <div
                    ref={popoverRef}
                    className="popover region-select__popover"
                    data-state={state}
                    role="dialog"
                    aria-label="勤務地を選択"
                >
                    <div className="region-select__body">
                        {renderGroup('エリア採用', AREAS, 'region-select-areas')}
                        {renderGroup('都道府県', PREFECTURES, 'region-select-prefectures')}
                    </div>
                    <div className="region-select__footer">
                        <button
                            type="button"
                            className="region-select__clear"
                            onClick={() => onChange([])}
                            disabled={value.length === 0}
                        >
                            選択をすべて解除
                        </button>
                        <button type="button" className="region-select__done" onClick={close}>
                            完了
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}

export default RegionSelect;
