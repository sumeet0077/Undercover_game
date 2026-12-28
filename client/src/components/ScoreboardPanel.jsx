import React from 'react';
import { Trophy } from 'lucide-react';
import { resolveAvatar } from '../utils/avatars';

const ScoreboardPanel = ({ scoreboard = [], title = 'PARTY SCOREBOARD', compact = false }) => {
    if (!Array.isArray(scoreboard) || scoreboard.length === 0) return null;

    const sorted = [...scoreboard].sort(
        (a, b) => (b.points || 0) - (a.points || 0) || (b.wins || 0) - (a.wins || 0) || (a.name || '').localeCompare(b.name || '')
    );

    return (
        <div className={`bg-slate-900/70 border border-gray-700 rounded-2xl ${compact ? 'p-3' : 'p-5'} w-full`}>
            <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2 text-amber-400 font-bold text-sm tracking-wider uppercase">
                    <Trophy size={16} />
                    <span>{title}</span>
                </div>
                <span className="text-[11px] text-gray-400 font-mono">{sorted.length} PLAYERS</span>
            </div>

            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {sorted.map((entry, idx) => (
                    <div
                        key={entry.name}
                        className="flex items-center justify-between bg-slate-800/80 border border-gray-700/70 rounded-xl px-3 py-2 text-sm"
                    >
                        <div className="flex items-center gap-2.5 min-w-0">
                            <span className={`font-mono text-xs font-bold w-5 text-center ${idx === 0 ? 'text-amber-400' : 'text-gray-500'}`}>
                                #{idx + 1}
                            </span>
                            <span className="text-lg shrink-0">{resolveAvatar(entry.avatar, idx)}</span>
                            <span className="font-semibold text-white truncate">{entry.name}</span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0 font-mono text-xs">
                            <span className="text-gray-400">{entry.wins || 0}W / {entry.gamesPlayed || 0}G</span>
                            <span className="bg-primary/20 text-primary border border-primary/40 px-2 py-0.5 rounded-full font-bold">
                                {entry.points || 0} pts
                            </span>
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
};

export default ScoreboardPanel;
