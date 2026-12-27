'use client';

import { useState, useEffect } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import Header from "@/components/Header";

const MIN_GAMES = 12;
const MIN_ROLE_GAMES = 3;
const MIN_ACTIVE_CANDIDATES = 3;

function formatNumber(num: number): string {
    if (Number.isInteger(num)) return num.toString();
    const fixed = num.toFixed(2);
    return fixed.endsWith('0') ? num.toFixed(1) : fixed;
}

interface RawGameResult {
    player_id: string;
    win_points: number;
    extra_points: number;
    penalty_points: number;
    discipline_penalties: number;
    best_move_points: number;
    compensation_points: number;
    total_game_score: number | null;
    role: string;
    player: {
        nickname: string;
    } | null;
    game: {
        winner_team: string;
        series_id: string;
        series: {
            season_id: string;
        } | null;
    } | null;
}

interface NominationWinner {
    id: string;
    title: string;
    nickname: string;
    metricLabel: string;
    metricValue: string;
    details: string;
    accent: "emerald" | "sky" | "amber" | "purple" | "rose";
}

interface SeasonSummary {
    seasonName: string;
    champion: NominationWinner | null;
    nominations: NominationWinner[];
}

interface PlayerAgg {
    id: string;
    nickname: string;
    games: number;
    wins: number;
    extraSum: number;
    seriesScores: Record<string, number>;
    // Ролевая статистика
    redGames: number;
    redScore: number;
    redWins: number;
    blackGames: number;
    blackScore: number;
    blackWins: number;
    donGames: number;
    donScore: number;
    donWins: number;
    sheriffGames: number;
    sheriffScore: number;
    sheriffWins: number;
}

const ACCENT_STYLES = {
    amber: {
        border: "border-amber-500/35 hover:border-amber-400/60",
        badge: "text-amber-300 bg-amber-500/10 border-amber-500/30",
        value: "text-amber-300",
        dot: "bg-amber-400 shadow-[0_0_8px_#fbbf24]",
    },
    emerald: {
        border: "border-emerald-500/30 hover:border-emerald-400/55",
        badge: "text-emerald-300 bg-emerald-500/10 border-emerald-500/30",
        value: "text-emerald-400",
        dot: "bg-emerald-400 shadow-[0_0_8px_#34d399]",
    },
    sky: {
        border: "border-sky-500/30 hover:border-sky-400/55",
        badge: "text-sky-300 bg-sky-500/10 border-sky-500/30",
        value: "text-sky-400",
        dot: "bg-sky-400 shadow-[0_0_8px_#38bdf8]",
    },
    purple: {
        border: "border-purple-500/30 hover:border-purple-400/55",
        badge: "text-purple-300 bg-purple-500/10 border-purple-500/30",
        value: "text-purple-400",
        dot: "bg-purple-400 shadow-[0_0_8px_#c084fc]",
    },
    rose: {
        border: "border-rose-500/30 hover:border-rose-400/55",
        badge: "text-rose-300 bg-rose-500/10 border-rose-500/30",
        value: "text-rose-400",
        dot: "bg-rose-400 shadow-[0_0_8px_#fb7185]",
    },
};

export default function Home() {
    const [playerCount, setPlayerCount] = useState<number>(0);
    const [gameCount, setGameCount] = useState<number>(0);
    const [redWinRate, setRedWinRate] = useState<number>(0);
    const [blackWinRate, setBlackWinRate] = useState<number>(0);
    const [summary, setSummary] = useState<SeasonSummary | null>(null);
    const [loading, setLoading] = useState<boolean>(true);

    useEffect(() => {
        async function loadSeasonSummary() {
            setLoading(true);

            // 1. Общее количество зарегистрированных игроков из базы
            const { count: totalPlayers } = await supabase
                .from('players')
                .select('*', { count: 'exact', head: true });

            if (totalPlayers !== null) setPlayerCount(totalPlayers);

            // 2. Получаем Сезон 1 (сначала ищем по названию или берём самый ранний сезон)
            const { data: seasonsData } = await supabase
                .from('seasons')
                .select('id, name, status, created_at')
                .order('created_at', { ascending: true });

            const targetSeason = seasonsData?.[0] ?? null;

            if (!targetSeason) {
                setLoading(false);
                return;
            }

            // 3. Все игры сезона 1 для подсчёта количества и % побед
            const { data: gamesData } = await supabase
                .from('games')
                .select(`
                    winner_team,
                    series:series!inner(season_id)
                `)
                .eq('series.season_id', targetSeason.id);

            if (gamesData && gamesData.length > 0) {
                const totalGames = gamesData.length;
                setGameCount(totalGames);

                const redWins = gamesData.filter((g) => {
                    const wt = (g.winner_team || '').toUpperCase();
                    return wt === 'RED' || wt === 'CIVILIANS';
                }).length;

                const redRate = Math.round((redWins / totalGames) * 100);
                setRedWinRate(redRate);
                setBlackWinRate(100 - redRate);
            }

            // 4. Все результаты игр сезона 1 для расчёта победителя и номинаций
            const { data: resultsData } = await supabase
                .from('game_results')
                .select(`
                    player_id,
                    win_points,
                    extra_points,
                    penalty_points,
                    discipline_penalties,
                    best_move_points,
                    compensation_points,
                    total_game_score,
                    role,
                    player:players(nickname),
                    game:games!inner(
                        winner_team,
                        series_id,
                        series:series!inner(season_id)
                    )
                `)
                .eq('game.series.season_id', targetSeason.id);

            if (resultsData && resultsData.length > 0) {
                const raw = resultsData as unknown as RawGameResult[];
                const map: Record<string, PlayerAgg> = {};

                raw.forEach((r) => {
                    const pId = r.player_id;
                    const seriesId = r.game?.series_id || 'unknown';

                    if (!map[pId]) {
                        map[pId] = {
                            id: pId,
                            nickname: r.player?.nickname || 'Неизвестный',
                            games: 0,
                            wins: 0,
                            extraSum: 0,
                            seriesScores: {},
                            redGames: 0,
                            redScore: 0,
                            redWins: 0,
                            blackGames: 0,
                            blackScore: 0,
                            blackWins: 0,
                            donGames: 0,
                            donScore: 0,
                            donWins: 0,
                            sheriffGames: 0,
                            sheriffScore: 0,
                            sheriffWins: 0,
                        };
                    }

                    const p = map[pId];
                    p.games += 1;

                    const winPts = Number(r.win_points || 0);
                    const extraPts = Number(r.extra_points || 0);
                    const bmPts = Number(r.best_move_points || 0);
                    const ciPts = Number(r.compensation_points || 0);
                    const penPts = Number(r.penalty_points || 0);
                    const discPts = Number(r.discipline_penalties || 0);

                    const gameTotal = r.total_game_score !== undefined && r.total_game_score !== null
                        ? Number(r.total_game_score)
                        : (winPts + extraPts + bmPts + ciPts - penPts - discPts);

                    p.seriesScores[seriesId] = (p.seriesScores[seriesId] || 0) + gameTotal;
                    p.extraSum += (extraPts - penPts);

                    const normRole = (r.role || '').toUpperCase();
                    const normWinner = (r.game?.winner_team || '').toUpperCase();

                    const isRedRole = normRole === 'CITIZEN' || normRole === 'RED';
                    const isSheriff = normRole === 'SHERIFF';
                    const isMafia = normRole === 'MAFIA' || normRole === 'BLACK';
                    const isDon = normRole === 'DON';

                    const isRedWin = normWinner === 'RED' || normWinner === 'CIVILIANS';
                    const isBlackWin = normWinner === 'BLACK' || normWinner === 'MAFIA';

                    const isWin = ((isRedRole || isSheriff) && isRedWin) || ((isMafia || isDon) && isBlackWin);
                    if (isWin) p.wins += 1;

                    if (isRedRole) {
                        p.redGames += 1;
                        p.redScore += gameTotal;
                        if (isWin) p.redWins += 1;
                    } else if (isMafia) {
                        p.blackGames += 1;
                        p.blackScore += gameTotal;
                        if (isWin) p.blackWins += 1;
                    } else if (isDon) {
                        p.donGames += 1;
                        p.donScore += gameTotal;
                        if (isWin) p.donWins += 1;
                    } else if (isSheriff) {
                        p.sheriffGames += 1;
                        p.sheriffScore += gameTotal;
                        if (isWin) p.sheriffWins += 1;
                    }
                });

                const getTop4Score = (p: PlayerAgg) =>
                    Object.values(p.seriesScores)
                        .sort((a, b) => b - a)
                        .slice(0, 4)
                        .reduce((acc, v) => acc + v, 0);

                // Игроки, прошедшие порог 12 игр
                const qualified = Object.values(map).filter(p => p.games >= MIN_GAMES);

                // 1. Победитель сезона (топ-4 серии -> победы -> доп. баллы)
                const championAgg = [...qualified].sort((a, b) => {
                    const scoreDiff = getTop4Score(b) - getTop4Score(a);
                    if (scoreDiff !== 0) return scoreDiff;
                    if (b.wins !== a.wins) return b.wins - a.wins;
                    return b.extraSum - a.extraSum;
                })[0];

                const champion: NominationWinner | null = championAgg
                    ? {
                        id: championAgg.id,
                        title: `Победитель · ${targetSeason.name}`,
                        nickname: championAgg.nickname,
                        metricLabel: "Баллы (топ-4 серии)",
                        metricValue: formatNumber(getTop4Score(championAgg)),
                        details: `${championAgg.wins} побед · ${championAgg.games} игр · Σ доп. ${formatNumber(championAgg.extraSum)}`,
                        accent: "amber",
                    }
                    : null;

                const nominations: NominationWinner[] = [];

                // 2. MVP (наибольшая сумма Σ extra_points - penalty_points -> победы -> топ-4)
                const mvpAgg = [...qualified].sort((a, b) => {
                    if (b.extraSum !== a.extraSum) return b.extraSum - a.extraSum;
                    if (b.wins !== a.wins) return b.wins - a.wins;
                    return getTop4Score(b) - getTop4Score(a);
                })[0];

                if (mvpAgg) {
                    nominations.push({
                        id: mvpAgg.id,
                        title: "MVP сезона",
                        nickname: mvpAgg.nickname,
                        metricLabel: "Доп. баллы (Σ)",
                        metricValue: formatNumber(mvpAgg.extraSum),
                        details: `${mvpAgg.wins} побед · ${mvpAgg.games} игр`,
                        accent: "amber",
                    });
                }

                // 3. Лучший Красный (только Мирный)
                const redCandidates = qualified.filter(p => p.redGames > 0);
                const bestRed = [...redCandidates].sort((a, b) => {
                    const avgDiff = (b.redScore / b.redGames) - (a.redScore / a.redGames);
                    if (Math.abs(avgDiff) > 1e-9) return avgDiff;
                    if (b.redWins !== a.redWins) return b.redWins - a.redWins;
                    return b.extraSum - a.extraSum;
                })[0];

                if (bestRed) {
                    nominations.push({
                        id: bestRed.id,
                        title: "Лучший Красный",
                        nickname: bestRed.nickname,
                        metricLabel: "Ср. балл",
                        metricValue: (bestRed.redScore / bestRed.redGames).toFixed(2),
                        details: `${bestRed.redGames} игр за мирного · ${bestRed.redWins} побед`,
                        accent: "emerald",
                    });
                }

                // 4. Лучший Чёрный (только Мафия)
                const blackCandidates = qualified.filter(p => p.blackGames > 0);
                const bestBlack = [...blackCandidates].sort((a, b) => {
                    const avgDiff = (b.blackScore / b.blackGames) - (a.blackScore / a.blackGames);
                    if (Math.abs(avgDiff) > 1e-9) return avgDiff;
                    if (b.blackWins !== a.blackWins) return b.blackWins - a.blackWins;
                    return b.extraSum - a.extraSum;
                })[0];

                if (bestBlack) {
                    nominations.push({
                        id: bestBlack.id,
                        title: "Лучший Чёрный",
                        nickname: bestBlack.nickname,
                        metricLabel: "Ср. балл",
                        metricValue: (bestBlack.blackScore / bestBlack.blackGames).toFixed(2),
                        details: `${bestBlack.blackGames} игр за мафию · ${bestBlack.blackWins} побед`,
                        accent: "sky",
                    });
                }

                // 5. Лучший Дон и Лучший Шериф (или объединённая Лучшая активная роль)
                const donCandidates = qualified.filter(p => p.donGames >= MIN_ROLE_GAMES);
                const sheriffCandidates = qualified.filter(p => p.sheriffGames >= MIN_ROLE_GAMES);

                const canSplitActiveRoles =
                    donCandidates.length >= MIN_ACTIVE_CANDIDATES &&
                    sheriffCandidates.length >= MIN_ACTIVE_CANDIDATES;

                if (canSplitActiveRoles) {
                    const bestDon = [...donCandidates].sort((a, b) => {
                        const avgDiff = (b.donScore / b.donGames) - (a.donScore / a.donGames);
                        if (Math.abs(avgDiff) > 1e-9) return avgDiff;
                        if (b.donWins !== a.donWins) return b.donWins - a.donWins;
                        return b.extraSum - a.extraSum;
                    })[0];

                    const bestSheriff = [...sheriffCandidates].sort((a, b) => {
                        const avgDiff = (b.sheriffScore / b.sheriffGames) - (a.sheriffScore / a.sheriffGames);
                        if (Math.abs(avgDiff) > 1e-9) return avgDiff;
                        if (b.sheriffWins !== a.sheriffWins) return b.sheriffWins - a.sheriffWins;
                        return b.extraSum - a.extraSum;
                    })[0];

                    if (bestDon) {
                        nominations.push({
                            id: bestDon.id,
                            title: "Лучший Дон",
                            nickname: bestDon.nickname,
                            metricLabel: "Ср. балл",
                            metricValue: (bestDon.donScore / bestDon.donGames).toFixed(2),
                            details: `${bestDon.donGames} игр на Доне · ${bestDon.donWins} побед`,
                            accent: "purple",
                        });
                    }

                    if (bestSheriff) {
                        nominations.push({
                            id: bestSheriff.id,
                            title: "Лучший Шериф",
                            nickname: bestSheriff.nickname,
                            metricLabel: "Ср. балл",
                            metricValue: (bestSheriff.sheriffScore / bestSheriff.sheriffGames).toFixed(2),
                            details: `${bestSheriff.sheriffGames} игр на Шерифе · ${bestSheriff.sheriffWins} побед`,
                            accent: "rose",
                        });
                    }
                } else {
                    const activeCandidates = qualified.filter(
                        p => (p.donGames + p.sheriffGames) >= MIN_ROLE_GAMES
                    );

                    const bestActive = [...activeCandidates].sort((a, b) => {
                        const aGames = a.donGames + a.sheriffGames;
                        const bGames = b.donGames + b.sheriffGames;
                        const aScore = a.donScore + a.sheriffScore;
                        const bScore = b.donScore + b.sheriffScore;
                        const avgDiff = (bScore / bGames) - (aScore / aGames);
                        if (Math.abs(avgDiff) > 1e-9) return avgDiff;

                        const aWins = a.donWins + a.sheriffWins;
                        const bWins = b.donWins + b.sheriffWins;
                        if (bWins !== aWins) return bWins - aWins;

                        return b.extraSum - a.extraSum;
                    })[0];

                    if (bestActive) {
                        const actGames = bestActive.donGames + bestActive.sheriffGames;
                        const actScore = bestActive.donScore + bestActive.sheriffScore;
                        const actWins = bestActive.donWins + bestActive.sheriffWins;

                        nominations.push({
                            id: bestActive.id,
                            title: "Лучшая активная роль",
                            nickname: bestActive.nickname,
                            metricLabel: "Ср. балл",
                            metricValue: (actScore / actGames).toFixed(2),
                            details: `${actGames} игр (Дон + Шериф) · ${actWins} побед`,
                            accent: "purple",
                        });
                    }
                }

                setSummary({
                    seasonName: targetSeason.name,
                    champion,
                    nominations,
                });
            }

            setLoading(false);
        }

        loadSeasonSummary();
    }, []);

    return (
        <div className="min-h-screen flex flex-col relative overflow-x-hidden" style={{ background: "#070d14", fontFamily: "var(--font-body)" }}>
            {/* Мягкая неоновая подсветка фона */}
            <div
                className="absolute -top-40 left-1/4 w-[600px] h-[600px] rounded-full pointer-events-none opacity-20 blur-3xl"
                style={{ background: "radial-gradient(circle, rgba(56,189,248,0.35) 0%, rgba(52,211,153,0.12) 60%, transparent 100%)" }}
            />
            <div
                className="absolute top-1/3 -right-40 w-[500px] h-[500px] rounded-full pointer-events-none opacity-15 blur-3xl"
                style={{ background: "radial-gradient(circle, rgba(251,191,36,0.25) 0%, rgba(52,211,153,0.1) 70%, transparent 100%)" }}
            />

            <Header />

            <main className="flex-1 w-full max-w-5xl mx-auto px-4 md:px-6 pt-24 pb-16 relative z-10 flex flex-col gap-10">

                {/* ВЕРХНИЙ БЛОК: Заголовок + статус завершения */}
                <section className="flex flex-col items-center text-center gap-4 pt-2">
                    <div
                        className="inline-flex items-center gap-2.5 px-4 py-2 rounded-full"
                        style={{
                            background: "linear-gradient(135deg, rgba(245,158,11,0.14) 0%, rgba(16,185,129,0.1) 100%)",
                            border: "1px solid rgba(251,191,36,0.35)",
                        }}
                    >
                        <span className="w-2 h-2 rounded-full bg-amber-400 shadow-[0_0_8px_#fbbf24]" />
                        <span className="text-xs font-bold tracking-wider uppercase text-amber-300">
                            {summary?.seasonName || "Сезон 1"} завершён · Итоги
                        </span>
                    </div>

                    <h1
                        style={{
                            fontFamily: "'Montserrat', sans-serif",
                            fontSize: "clamp(2.2rem, 5vw, 3.6rem)",
                            fontWeight: 900,
                            lineHeight: 1.08,
                            letterSpacing: "-0.03em",
                            color: "#e2e8f0",
                        }}
                    >
                        Итоги{" "}
                        <span
                            style={{
                                background: "linear-gradient(95deg, #fbbf24 0%, #34d399 55%, #38bdf8 100%)",
                                WebkitBackgroundClip: "text",
                                WebkitTextFillColor: "transparent",
                            }}
                        >
                            первого сезона
                        </span>
                    </h1>

                    <p className="text-sm text-slate-400 max-w-lg leading-relaxed">
                        Спортивная Мафия · городской клуб Каменск-Шахтинский
                    </p>

                    <div className="flex flex-wrap items-center justify-center gap-3 mt-1">
                        <Link
                            href="/rating"
                            className="px-5 py-2.5 rounded-xl text-xs font-bold transition-opacity hover:opacity-90 flex items-center justify-center"
                            style={{
                                background: "linear-gradient(135deg, #1a6b8a, #0e8c6a)",
                                color: "#fff",
                            }}
                        >
                            Таблица рейтинга
                        </Link>
                        <Link
                            href="/games"
                            className="px-5 py-2.5 rounded-xl text-xs font-semibold transition-colors border border-slate-700/80 bg-[#0b1522]/70 text-slate-300 hover:text-white hover:border-slate-500 flex items-center justify-center"
                        >
                            Архив партий
                        </Link>
                    </div>
                </section>

                {/* МЕТРИКИ СЕЗОНА */}
                <section className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div className="bg-[#0b1522]/85 border border-slate-800/80 rounded-2xl px-5 py-4 flex items-center justify-between">
                        <div>
                            <div className="text-[10px] uppercase font-bold tracking-wider text-slate-500">Игроков в базе</div>
                            <div className="text-xs text-slate-400 mt-0.5">зарегистрировано</div>
                        </div>
                        <div className="text-2xl font-black text-slate-100">{playerCount}</div>
                    </div>

                    <div className="bg-[#0b1522]/85 border border-slate-800/80 rounded-2xl px-5 py-4 flex items-center justify-between">
                        <div>
                            <div className="text-[10px] uppercase font-bold tracking-wider text-slate-500">Сыграно игр</div>
                            <div className="text-xs text-slate-400 mt-0.5">в первом сезоне</div>
                        </div>
                        <div className="text-2xl font-black text-sky-400">{gameCount}</div>
                    </div>

                    <div className="bg-[#0b1522]/85 border border-slate-800/80 rounded-2xl px-5 py-4 flex items-center justify-between">
                        <div>
                            <div className="text-[10px] uppercase font-bold tracking-wider text-slate-500">Побед мирных</div>
                            <div className="text-xs text-slate-400 mt-0.5">vs {blackWinRate}% мафии</div>
                        </div>
                        <div className="text-2xl font-black text-emerald-400">{redWinRate}%</div>
                    </div>
                </section>

                {/* ПОБЕДИТЕЛЬ СЕЗОНА И НОМИНАЦИИ */}
                {loading ? (
                    <div className="text-center py-12 text-xs font-semibold text-slate-500 animate-pulse">
                        Подсчитываем итоги сезона...
                    </div>
                ) : !summary || !summary.champion ? (
                    <div className="text-center py-12 rounded-2xl border border-dashed border-slate-800 bg-[#0b1522]/50 text-xs text-slate-400">
                        Недостаточно данных для подведения итогов (порог номинации — {MIN_GAMES} игр).
                    </div>
                ) : (
                    <section className="flex flex-col gap-5">
                        {/* Главная карточка: Победитель сезона */}
                        <Link
                            href={`/players/${summary.champion.id}`}
                            className="group relative rounded-2xl p-6 md:p-7 border transition-all duration-300 hover:-translate-y-0.5 overflow-hidden"
                            style={{
                                background: "linear-gradient(135deg, rgba(245,158,11,0.12) 0%, rgba(13,22,33,0.96) 45%, rgba(16,185,129,0.1) 100%)",
                                borderColor: "rgba(251,191,36,0.4)",
                                boxShadow: "0 20px 50px rgba(0,0,0,0.5), 0 0 30px rgba(251,191,36,0.08)",
                            }}
                        >
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                                <div>
                                    <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-amber-300 mb-2">
                                        <span className="w-2 h-2 rounded-full bg-amber-400 shadow-[0_0_8px_#fbbf24]" />
                                        {summary.champion.title}
                                    </div>
                                    <div className="text-2xl md:text-3xl font-black text-slate-100 group-hover:text-amber-200 transition-colors">
                                        {summary.champion.nickname}
                                    </div>
                                    <div className="text-xs text-slate-400 mt-1.5">
                                        {summary.champion.details}
                                    </div>
                                </div>

                                <div className="sm:text-right flex sm:flex-col items-baseline sm:items-end gap-2 sm:gap-0.5">
                                    <div className="text-3xl md:text-4xl font-black text-amber-300 tracking-tight">
                                        {summary.champion.metricValue}
                                    </div>
                                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                                        {summary.champion.metricLabel}
                                    </div>
                                </div>
                            </div>
                        </Link>

                        {/* Сетка номинаций */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                            {summary.nominations.map((nom) => {
                                const style = ACCENT_STYLES[nom.accent];
                                return (
                                    <Link
                                        key={nom.title}
                                        href={`/players/${nom.id}`}
                                        className={`group rounded-2xl p-5 border bg-[#0b1522]/90 flex flex-col justify-between gap-4 transition-all duration-300 hover:-translate-y-0.5 ${style.border}`}
                                    >
                                        <div>
                                            <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider border ${style.badge}`}>
                                                <span className={`w-1.5 h-1.5 rounded-full ${style.dot}`} />
                                                {nom.title}
                                            </div>

                                            <div className="text-lg font-black text-slate-100 mt-3 group-hover:text-white transition-colors truncate">
                                                {nom.nickname}
                                            </div>
                                        </div>

                                        <div className="pt-3 border-t border-slate-800/80 flex items-end justify-between gap-2">
                                            <div className="text-[11px] text-slate-400 leading-snug">
                                                {nom.details}
                                            </div>
                                            <div className="text-right flex-shrink-0">
                                                <div className={`text-xl font-black leading-none ${style.value}`}>
                                                    {nom.metricValue}
                                                </div>
                                                <div className="text-[9px] uppercase font-bold text-slate-500 mt-1">
                                                    {nom.metricLabel}
                                                </div>
                                            </div>
                                        </div>
                                    </Link>
                                );
                            })}
                        </div>
                    </section>
                )}
            </main>

            <footer
                className="px-6 md:px-10 py-5 flex items-center justify-center"
                style={{ borderTop: "1px solid #142030" }}
            >
                <span style={{ fontSize: "0.72rem", color: "#2d4a5a" }}>
                    © 2026 KamenskMafia · Сезон 1 завершён
                </span>
            </footer>
        </div>
    );
}