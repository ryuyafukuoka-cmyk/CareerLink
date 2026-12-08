import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { AREAS, PREFECTURE_GROUPS, getRegionName } from '@shared/definitions';
import Checkbox from '@/components/Checkbox/Checkbox.jsx';
import { useFormField } from '@/components/FormField/useFormField.js';
import { useAnchoredPosition } from '@/hooks/useAnchoredPosition.js';
import { usePresence } from '@/hooks/usePresence.js';
import { classNames } from '@/utils/classNames.js';
import '@/styles/popover.css';
import './RegionSelect.css';

const MAX_NAMES_IN_SUMMARY = 3;
// Controls that take focus with Tab (the dialog panel has tabindex=-1 and is not one of them).
const TAB_STOPS = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';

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
// content below. It is drawn outside the component that opened it (inside the surrounding
// dialog layer, or the page body), so a transformed parent (a dialog that steps back while
// another one opens) can never move it. It stays open while regions are picked and closes only
// with 完了, Esc, a press outside, or Tab to a control outside.
// value: region IDs (string[]). onChange gets the new array, in ID order.
function RegionSelect({ value, onChange, disabled = false, className }) {
    const field = useFormField();
    const wrapperRef = useRef(null);
    const popoverRef = useRef(null);
    const triggerRef = useRef(null);
    const [open, setOpen] = useState(false);
    const [layer, setLayer] = useState(null); // where the list is drawn, chosen when it opens

    const { mounted, state } = usePresence(open);
    useAnchoredPosition(wrapperRef, popoverRef, mounted && layer !== null);

    // Close on a press outside the box and the list. The list is not inside the wrapper in the
    // DOM any more, so both are checked.
    useEffect(() => {
        if (!open) return undefined;
        function handlePointerDown(event) {
            const path = event.composedPath();
            const inside = path.includes(wrapperRef.current) || path.includes(popoverRef.current);
            // A node that was replaced by a re-render is not an outside click.
            if (inside || !document.contains(event.target)) return;
            // On a dialog's dimmed backdrop the first press only closes the list; it must not
            // also close the dialog. (Cancelling pointerdown suppresses the mouse events.)
            if (event.target.classList?.contains('overlay__backdrop')) event.preventDefault();
            setOpen(false);
        }
        document.addEventListener('pointerdown', handlePointerDown);
        return () => document.removeEventListener('pointerdown', handlePointerDown);
    }, [open]);

    function toggleOpen(event) {
        if (!open) {
            setLayer(wrapperRef.current.closest('.overlay') ?? document.body);
            // Opened with the keyboard: move into the list (it is not next in tab order inside a dialog).
            if (event.detail === 0) {
                setTimeout(() => popoverRef.current?.querySelector('input')?.focus(), 0);
            }
        }
        setOpen(!open);
    }

    function toggle(id) {
        const next = value.includes(id) ? value.filter((v) => v !== id) : [...value, id];
        onChange(next.sort((a, b) => Number(a) - Number(b)));
    }

    function close() {
        setOpen(false);
        triggerRef.current?.focus();
    }

    function renderGroup(title, regions, titleId, sub = false) {
        return (
            <div
                key={titleId}
                className="region-select__group"
                data-sub={sub || undefined}
                role="group"
                aria-labelledby={titleId}
            >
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
                // Tab moved focus to a control outside: close. Focus going to the dialog panel
                // or the page (a click on a label) is not leaving, so it never closes the list.
                const next = event.relatedTarget;
                if (
                    open &&
                    next instanceof Element &&
                    next.matches(TAB_STOPS) &&
                    !wrapperRef.current.contains(next) &&
                    !popoverRef.current?.contains(next)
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
                onClick={toggleOpen}
            >
                <span className="region-select__text" data-empty={value.length === 0 || undefined}>
                    {summarize(value)}
                </span>
                <ChevronDown size={16} aria-hidden="true" />
            </button>

            {mounted &&
                layer &&
                createPortal(
                    <div
                        ref={popoverRef}
                        className="popover region-select__popover"
                        data-state={state}
                        role="dialog"
                        aria-label="勤務地を選択"
                    >
                        <div className="region-select__body">
                            {renderGroup('エリア採用', AREAS, 'region-select-areas')}
                            <div className="region-select__prefectures">
                                <span className="region-select__legend">都道府県</span>
                                {PREFECTURE_GROUPS.map((group, index) =>
                                    renderGroup(
                                        group.name,
                                        group.prefectures,
                                        `region-select-prefectures-${index}`,
                                        true,
                                    ),
                                )}
                            </div>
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
                            <button
                                type="button"
                                className="region-select__done"
                                onClick={close}
                                onKeyDown={(event) => {
                                    // Last control of the list: Tab leaves it and closes it.
                                    if (event.key === 'Tab' && !event.shiftKey) {
                                        event.preventDefault();
                                        close();
                                    }
                                }}
                            >
                                完了
                            </button>
                        </div>
                    </div>,
                    layer,
                )}
        </div>
    );
}

export default RegionSelect;
