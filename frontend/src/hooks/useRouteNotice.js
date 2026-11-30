import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from '@/components/Toast/toast.js';
import { getMessage } from '@/messages';

// Result message from another page (location.state = { noticeId, noticeTone }): show it once
// as a toast, then remove it from the history entry so a refresh does not show it again.
// Other state (for example backTo) is kept.
export function useRouteNotice() {
    const { state, pathname, search } = useLocation();
    const navigate = useNavigate();

    useEffect(() => {
        if (!state?.noticeId) return;
        const { noticeId, noticeTone, ...rest } = state;
        const show = noticeTone === 'error' ? toast.error : toast.success;
        show(getMessage(noticeId));
        navigate(`${pathname}${search}`, { replace: true, state: rest });
    }, [state, navigate, pathname, search]);
}
