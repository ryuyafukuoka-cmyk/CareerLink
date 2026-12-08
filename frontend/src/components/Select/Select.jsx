import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { classNames } from '@/utils/classNames.js';
import { useFormField } from '@/components/FormField/useFormField.js';
import { useAnchoredPosition } from '@/hooks/useAnchoredPosition.js';
import { usePresence } from '@/hooks/usePresence.js';
import '@/styles/popover.css';
import '@/components/Combobox/Combobox.css'; // the list looks the same as the Combobox list
import './Select.css';

// Next enabled option from `from` in direction `step` (+1 / -1). Stays put at either end.
function nextEnabled(list, from, step) {
    for (let i = from + step; i >= 0 && i < list.length; i += step) {
        if (!list[i].disabled) return i;
    }
    return from;
}

// Drop-down. options: [{ value, label, disabled? }].
// placeholder: text of an empty first option (value ''). Leave undefined for no empty option.
// onChange gets an event-like object: event.target.value is the chosen value.
function Select({ options, placeholder, value, onChange, disabled = false, className, ...rest }) {
    const field = useFormField();
    const autoId = useId();
    const id = field?.id ?? autoId;
    const listId = `${id}-listbox`;

    const triggerRef = useRef(null);
    const listRef = useRef(null);
    const [open, setOpen] = useState(false);
    const [activeIndex, setActiveIndex] = useState(0);
    const [layer, setLayer] = useState(null); // where the list is drawn, chosen when it opens

    const items =
        placeholder === undefined ? options : [{ value: '', label: placeholder }, ...options];
    const selectedIndex = items.findIndex((item) => String(item.value) === String(value ?? ''));
    const selected = items[selectedIndex] ?? items[0];
    const active = Math.min(activeIndex, items.length - 1);
    const expanded = open && !disabled;

    const { mounted, state } = usePresence(expanded);
    useAnchoredPosition(triggerRef, listRef, mounted && layer !== null, { matchWidth: true });

    // Keep the highlighted option visible while moving with the keyboard.
    useEffect(() => {
        if (expanded) listRef.current?.children[active]?.scrollIntoView?.({ block: 'nearest' });
    }, [expanded, active]);

    function openList() {
        setLayer(triggerRef.current.closest('.overlay') ?? document.body);
        setActiveIndex(Math.max(selectedIndex, 0));
        setOpen(true);
    }

    function choose(item) {
        if (!item || item.disabled) return;
        setOpen(false);
        if (item !== selected) onChange?.({ target: { value: String(item.value) } });
    }

    function handleKeyDown(event) {
        const { key } = event;
        if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '].includes(key)) {
            event.preventDefault();
            if (!expanded) openList();
            else if (key === 'ArrowDown') setActiveIndex(nextEnabled(items, active, 1));
            else if (key === 'ArrowUp') setActiveIndex(nextEnabled(items, active, -1));
            else if (key === 'Home') setActiveIndex(nextEnabled(items, -1, 1));
            else if (key === 'End') setActiveIndex(nextEnabled(items, items.length, -1));
            else choose(items[active]);
        } else if (key === 'Escape' && expanded) {
            // Close the list only; do not close a surrounding dialog.
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
        } else if (key === 'Tab') {
            setOpen(false);
        }
    }

    return (
        <>
            <button
                {...rest}
                ref={triggerRef}
                id={id}
                type="button"
                role="combobox"
                aria-haspopup="listbox"
                aria-expanded={expanded}
                aria-controls={listId}
                aria-activedescendant={expanded ? `${id}-opt-${active}` : undefined}
                aria-invalid={field?.invalid || undefined}
                aria-required={field?.required || undefined}
                aria-describedby={field?.describedBy}
                className={classNames(
                    'form-control',
                    'select__trigger',
                    field?.invalid && 'form-control--invalid',
                    className,
                )}
                disabled={disabled}
                onClick={() => {
                    triggerRef.current.focus(); // Safari does not focus a clicked button
                    if (expanded) setOpen(false);
                    else openList();
                }}
                onKeyDown={handleKeyDown}
                // Space would fire a second click on keyup.
                onKeyUp={(event) => event.key === ' ' && event.preventDefault()}
                onBlur={() => setOpen(false)}
            >
                <span className="select__text" data-empty={!selected?.value || undefined}>
                    {selected?.label}
                </span>
                <ChevronDown size={16} aria-hidden="true" />
            </button>

            {mounted &&
                layer &&
                createPortal(
                    <ul
                        ref={listRef}
                        id={listId}
                        role="listbox"
                        data-state={state}
                        className="popover combobox__list"
                        // Keep focus on the button while clicking an option.
                        onMouseDown={(event) => event.preventDefault()}
                    >
                        {items.map((item, index) => (
                            <li
                                key={item.value}
                                id={`${id}-opt-${index}`}
                                role="option"
                                aria-selected={item === selected}
                                aria-disabled={item.disabled || undefined}
                                style={{ '--i': index }}
                                className={classNames(
                                    'popover__item',
                                    'combobox__option',
                                    index === active && 'combobox__option--active',
                                    item.disabled && 'combobox__option--disabled',
                                )}
                                onMouseMove={() => !item.disabled && setActiveIndex(index)}
                                onClick={() => choose(item)}
                            >
                                <span>{item.label}</span>
                                {item === selected && <Check size={16} aria-hidden="true" />}
                            </li>
                        ))}
                    </ul>,
                    layer,
                )}
        </>
    );
}

export default Select;
