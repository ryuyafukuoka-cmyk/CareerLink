import { Fragment, useMemo } from 'react';
import { classNames } from '@/utils/classNames.js';
import { parseBlocks } from '@/utils/markdown.js';
import './Markdown.css';

// Renders Markdown text (Notion-style) as read-only content. Plain text still looks the same:
// single line breaks are kept. Raw HTML is shown as text, links open in a new tab.
// Headings are shifted down (# renders as h3) so they never outrank the page's own h1 / h2.
// children: the Markdown string. Empty or blank text renders nothing.
const HEADING_TAGS = ['h3', 'h4', 'h5', 'h6', 'h6', 'h6'];

function Inline({ nodes }) {
    return nodes.map((node, index) => {
        switch (node.type) {
            case 'text':
                return <Fragment key={index}>{node.value}</Fragment>;
            case 'br':
                return <br key={index} />;
            case 'code':
                return <code key={index}>{node.value}</code>;
            case 'strong':
                return (
                    <strong key={index}>
                        <Inline nodes={node.children} />
                    </strong>
                );
            case 'em':
                return (
                    <em key={index}>
                        <Inline nodes={node.children} />
                    </em>
                );
            case 'del':
                return (
                    <del key={index}>
                        <Inline nodes={node.children} />
                    </del>
                );
            case 'link':
                return (
                    <a key={index} href={node.href} target="_blank" rel="noopener noreferrer">
                        <Inline nodes={node.children} />
                    </a>
                );
            default:
                return null;
        }
    });
}

function List({ node }) {
    const Tag = node.ordered ? 'ol' : 'ul';
    return (
        <Tag>
            {node.items.map((item, index) => (
                <li key={index} className={item.checked === null ? undefined : 'markdown__task'}>
                    {item.checked !== null && (
                        <input type="checkbox" checked={item.checked} disabled readOnly />
                    )}
                    <Inline nodes={item.inline} />
                    {item.children.map((child, childIndex) => (
                        <List key={childIndex} node={child} />
                    ))}
                </li>
            ))}
        </Tag>
    );
}

function Blocks({ blocks }) {
    return blocks.map((block, index) => {
        switch (block.type) {
            case 'heading': {
                const Tag = HEADING_TAGS[block.level - 1];
                return (
                    <Tag key={index}>
                        <Inline nodes={block.children} />
                    </Tag>
                );
            }
            case 'paragraph':
                return (
                    <p key={index}>
                        <Inline nodes={block.children} />
                    </p>
                );
            case 'list':
                return <List key={index} node={block} />;
            case 'quote':
                return (
                    <blockquote key={index}>
                        <Blocks blocks={block.children} />
                    </blockquote>
                );
            case 'code':
                return (
                    <pre key={index}>
                        <code>{block.value}</code>
                    </pre>
                );
            case 'hr':
                return <hr key={index} />;
            case 'table':
                return (
                    <div key={index} className="markdown__table-wrap">
                        <table>
                            <thead>
                                <tr>
                                    {block.head.map((cell, cellIndex) => (
                                        <th key={cellIndex}>
                                            <Inline nodes={cell} />
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {block.rows.map((row, rowIndex) => (
                                    <tr key={rowIndex}>
                                        {row.map((cell, cellIndex) => (
                                            <td key={cellIndex}>
                                                <Inline nodes={cell} />
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                );
            default:
                return null;
        }
    });
}

function Markdown({ children, className }) {
    const blocks = useMemo(() => parseBlocks(children), [children]);
    if (blocks.length === 0) return null;
    return (
        <div className={classNames('markdown', className)}>
            <Blocks blocks={blocks} />
        </div>
    );
}

export default Markdown;
