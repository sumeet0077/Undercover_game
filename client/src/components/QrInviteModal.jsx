import React, { useMemo, useState, useRef, useEffect } from 'react';
import { X, Copy, Check, QrCode } from 'lucide-react';
import { generateQrSvgData } from '../utils/qrCode';

const QrInviteModal = ({ roomId, serverUrl = '', onClose }) => {
    const [copiedLink, setCopiedLink] = useState(false);
    const [copiedCode, setCopiedCode] = useState(false);
    const copyLinkTimerRef = useRef(null);
    const copyCodeTimerRef = useRef(null);

    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.key === 'Escape') onClose?.();
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            if (copyLinkTimerRef.current) clearTimeout(copyLinkTimerRef.current);
            if (copyCodeTimerRef.current) clearTimeout(copyCodeTimerRef.current);
        };
    }, [onClose]);

    const inviteUrl = useMemo(() => {
        const base = typeof window === 'undefined'
            ? `https://sigmabluff.app/?room=${roomId}`
            : `${window.location.origin}/?room=${roomId}`;
        const cleanServer = typeof serverUrl === 'string' ? serverUrl.trim() : '';
        return cleanServer ? `${base}&server=${encodeURIComponent(cleanServer)}` : base;
    }, [roomId, serverUrl]);

    const { qrData, qrError } = useMemo(() => {
        try {
            return { qrData: generateQrSvgData(inviteUrl), qrError: null };
        } catch (err) {
            return { qrData: null, qrError: err?.message || 'Invite URL too long for QR code' };
        }
    }, [inviteUrl]);

    const copyLink = () => {
        navigator.clipboard?.writeText(inviteUrl);
        setCopiedLink(true);
        if (copyLinkTimerRef.current) clearTimeout(copyLinkTimerRef.current);
        copyLinkTimerRef.current = setTimeout(() => {
            setCopiedLink(false);
            copyLinkTimerRef.current = null;
        }, 2000);
    };

    const copyCode = () => {
        navigator.clipboard?.writeText(roomId);
        setCopiedCode(true);
        if (copyCodeTimerRef.current) clearTimeout(copyCodeTimerRef.current);
        copyCodeTimerRef.current = setTimeout(() => {
            setCopiedCode(false);
            copyCodeTimerRef.current = null;
        }, 2000);
    };

    return (
        <div
            className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Room QR Invite"
        >
            <div className="bg-slate-900 border border-gray-700 rounded-3xl p-6 max-w-sm w-full text-center shadow-2xl relative">
                <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close invite modal"
                    className="absolute top-4 right-4 text-gray-400 hover:text-white p-1 rounded-lg bg-slate-800"
                >
                    <X size={18} />
                </button>

                <div className="flex items-center justify-center gap-2 text-primary font-bold mb-2">
                    <QrCode size={20} />
                    <span>INVITE PLAYERS</span>
                </div>
                <p className="text-xs text-gray-400 mb-4">Scan QR code or share the room link below</p>

                {qrData && !qrError ? (
                    <div className="bg-white p-4 rounded-2xl inline-block mb-4 shadow-inner">
                        <svg
                            width={200}
                            height={200}
                            viewBox={qrData.viewBox}
                            role="img"
                            aria-label={`QR Code for room ${roomId}`}
                            shapeRendering="crispEdges"
                        >
                            <rect width="100%" height="100%" fill="#ffffff" />
                            <path d={qrData.pathD} fill="#0f172a" />
                        </svg>
                    </div>
                ) : (
                    <div className="bg-slate-800/80 border border-amber-500/40 rounded-2xl p-4 mb-4 text-xs text-amber-200">
                        Invite URL too long for QR code — use Copy Link below
                    </div>
                )}

                <div className="bg-slate-800 rounded-xl p-3 mb-3 flex items-center justify-between border border-gray-700">
                    <span className="text-xs text-gray-400">ROOM CODE</span>
                    <span className="font-mono font-bold text-lg tracking-widest text-white">{roomId}</span>
                    <button
                        type="button"
                        onClick={copyCode}
                        className="text-xs bg-slate-700 hover:bg-slate-600 px-2.5 py-1 rounded-lg text-gray-200 flex items-center gap-1"
                    >
                        {copiedCode ? <Check size={14} className="text-green-400" /> : <Copy size={14} />}
                        {copiedCode ? 'Copied' : 'Copy'}
                    </button>
                </div>

                <div className="bg-slate-800/70 rounded-xl p-2.5 mb-4 text-xs text-gray-300 font-mono break-all border border-gray-700/60">
                    {inviteUrl}
                </div>

                <button
                    type="button"
                    onClick={copyLink}
                    className="w-full bg-primary hover:bg-violet-600 text-white font-bold py-3 rounded-xl flex items-center justify-center gap-2 transition-colors"
                >
                    {copiedLink ? <Check size={18} /> : <Copy size={18} />}
                    {copiedLink ? 'INVITE LINK COPIED!' : 'COPY INVITE LINK'}
                </button>
            </div>
        </div>
    );
};

export default QrInviteModal;
