import { PanelRightOpen } from 'lucide-react';
import './RecordQuickView.css';

// Small icon button that opens the record quick view (RecordQuickView) from a list row.
// label: what the screen reader announces, for example `2026/11/20の記録をクイックビューで開く`.
function QuickViewButton({ label, onClick }) {
    return (
        <button
            type="button"
            className="quick-view-button"
            aria-label={label}
            title="クイックビュー"
            onClick={onClick}
        >
            <PanelRightOpen size={16} aria-hidden="true" />
        </button>
    );
}

export default QuickViewButton;
