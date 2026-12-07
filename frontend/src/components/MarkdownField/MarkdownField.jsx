import { useState } from 'react';
import { classNames } from '@/utils/classNames.js';
import Markdown from '@/components/Markdown/Markdown.jsx';
import TextArea from '@/components/TextArea/TextArea.jsx';
import './MarkdownField.css';

// Long-text input that accepts Markdown (like Notion): write in the box, check it in "プレビュー".
// Drop-in for TextArea inside a FormField: pass value + onChange (native event) and rows.
// The textarea stays mounted while previewing, so the typed text and the field wiring are kept.
function MarkdownField({ rows = 8, className, value, ...rest }) {
    const [mode, setMode] = useState('edit');
    const previewing = mode === 'preview';
    const text = value ?? '';

    return (
        <div className={classNames('markdown-field', className)}>
            <div className="markdown-field__bar">
                <span className="markdown-field__hint">
                    Markdown が使えます（# 見出し ／ - リスト ／ **太字** ／ 表 ／ コード）
                </span>
                <div className="markdown-field__modes" role="group" aria-label="表示の切り替え">
                    <button
                        type="button"
                        className="markdown-field__mode"
                        aria-pressed={!previewing}
                        onClick={() => setMode('edit')}
                    >
                        編集
                    </button>
                    <button
                        type="button"
                        className="markdown-field__mode"
                        aria-pressed={previewing}
                        onClick={() => setMode('preview')}
                    >
                        プレビュー
                    </button>
                </div>
            </div>
            <TextArea {...rest} value={text} rows={rows} hidden={previewing} />
            {previewing && (
                <div className="markdown-field__preview">
                    {text.trim() ? (
                        <Markdown>{text}</Markdown>
                    ) : (
                        <p className="markdown-field__empty">プレビューする内容がありません。</p>
                    )}
                </div>
            )}
        </div>
    );
}

export default MarkdownField;
