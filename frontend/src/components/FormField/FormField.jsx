import { useId } from 'react';
import { classNames } from '@/utils/classNames.js';
import { FormFieldContext } from './FormFieldContext.js';
import './FormField.css';

// Label + input + hint + error text for one form item.
// TextInput / TextArea / Select placed inside pick up the id and error state automatically.
// group: use for several controls under one label (checkbox or radio lists). Renders a div with role="group" (a real fieldset/legend ignores flex gap, so its label
// would sit tighter than the labels of single fields).
function FormField({ label, required = false, error, hint, group = false, className, children }) {
    const id = useId();
    const errorId = `${id}-error`;
    const hintId = `${id}-hint`;
    const labelId = `${id}-label`;
    const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined;
    const Label = group ? 'span' : 'label';

    return (
        <FormFieldContext.Provider value={{ id, invalid: Boolean(error), required, describedBy }}>
            <div
                className={classNames('form-field', error && 'form-field--error', className)}
                {...(group ? { role: 'group', 'aria-labelledby': labelId } : {})}
            >
                <Label
                    id={labelId}
                    className="form-field__label"
                    {...(group ? {} : { htmlFor: id })}
                >
                    {label}
                    {required && (
                        <span className="form-field__required">
                            <span aria-hidden="true">必須</span>
                            <span className="visually-hidden">（必須）</span>
                        </span>
                    )}
                </Label>
                {hint && (
                    <p id={hintId} className="form-field__hint">
                        {hint}
                    </p>
                )}
                {children}
                {error && (
                    <p id={errorId} className="form-field__error" role="alert">
                        {error}
                    </p>
                )}
            </div>
        </FormFieldContext.Provider>
    );
}

export default FormField;
