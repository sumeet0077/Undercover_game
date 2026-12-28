import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../models/player.dart';
import '../models/room.dart';
import '../providers/game_provider.dart';
import '../services/audio_service.dart';
import '../services/tts_service.dart';
import '../widgets/secret_word_card.dart';
import 'landing_screen.dart';
import 'lobby_screen.dart';

class GameScreen extends StatefulWidget {
  const GameScreen({super.key});

  @override
  State<GameScreen> createState() => _GameScreenState();
}

class _GameScreenState extends State<GameScreen>
    with WidgetsBindingObserver, SingleTickerProviderStateMixin {
  final TextEditingController _descController = TextEditingController();
  final TextEditingController _glitchGuessController = TextEditingController();
  final ScrollController _scrollController = ScrollController();
  late AnimationController _animationController;
  GameProvider? _gameProvider;
  Timer? _countdownTicker;
  bool _isNavigating = false;
  int _lastAnnouncedRound = 0;
  int _lastAnnouncedSeq = -1;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _animationController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 300),
    );
    TtsService.instance.init();
    AudioService.instance.init();

    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      _gameProvider = Provider.of<GameProvider>(context, listen: false);
      _gameProvider?.addListener(_checkRoundChange);
      _checkRoundChange();
    });
  }

  void _ensureCountdownTicker(bool active) {
    if (active && _countdownTicker == null) {
      _countdownTicker = Timer.periodic(const Duration(seconds: 1), (_) {
        if (mounted) setState(() {});
      });
    } else if (!active && _countdownTicker != null) {
      _countdownTicker?.cancel();
      _countdownTicker = null;
    }
  }

  void _checkRoundChange() {
    if (!mounted) return;
    final provider = _gameProvider ?? Provider.of<GameProvider>(context, listen: false);
    if (provider.room == null) return;

    final currentRound = provider.room!.round;
    final currentSeq = provider.gameStartSeq;
    if ((currentSeq != _lastAnnouncedSeq || currentRound != _lastAnnouncedRound) &&
        provider.room!.phase == 'DESCRIPTION') {
      _lastAnnouncedSeq = currentSeq;
      _lastAnnouncedRound = currentRound;
      TtsService.instance.speak('Round $currentRound');
    }
  }

  @override
  void dispose() {
    _countdownTicker?.cancel();
    _gameProvider?.removeListener(_checkRoundChange);
    WidgetsBinding.instance.removeObserver(this);
    _animationController.dispose();
    _descController.dispose();
    _glitchGuessController.dispose();
    _scrollController.dispose();
    TtsService.instance.stop();
    super.dispose();
  }

  String _getRoleDisplayName(String role) {
    switch (role) {
      case 'PACK':
        return 'The Pack';
      case 'SIGMA':
        return 'The Sigma';
      case 'GLITCH':
        return 'The gLiTcH';
      default:
        return role;
    }
  }

  String _getWinnerDisplayName(String? winners) {
    switch (winners) {
      case 'PACK':
        return 'THE PACK WINS!';
      case 'SIGMA':
        return 'THE SIGMA WINS!';
      case 'GLITCH':
        return 'THE gLiTcH WINS!';
      default:
        return '$winners WIN!';
    }
  }

  String _getVictoryCaption(String? winners) {
    switch (winners) {
      case 'PACK':
        return 'Collective Aura Intact. The Sigma has been neutralized.';
      case 'SIGMA':
        return 'TOTAL SIGMA DOMINATION';
      case 'GLITCH':
        return 'SYSTEM REBOOT. The gLiTcH just stole your aura.';
      default:
        return '';
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      context.read<GameProvider>().requestSync();
    }
  }

  @override
  Widget build(BuildContext context) {
    final gameProvider = context.watch<GameProvider>();
    final room = gameProvider.room;

    final Map<String, dynamic>? effectiveGameResult = gameProvider.gameResult ??
        (room != null && room.status == 'GAMEOVER'
            ? {
                'winners': room.winners,
                'allRoles': room.players
                    .map((p) => {
                          'id': p.id,
                          'name': p.name,
                          'role': p.role,
                          'word': p.word,
                          'avatar': p.avatarDisplay,
                          'isSpectator': p.isSpectator,
                        })
                    .toList(),
                if (room.wordPair != null) 'wordPair': room.wordPair,
                if (room.scoreboard.isNotEmpty) 'scoreboard': room.scoreboard,
                if (room.glitchGuess != null) 'glitchGuess': room.glitchGuess,
              }
            : null);

    final elimInfo = gameProvider.eliminatedInfo;

    final me = room?.findMe(gameProvider.socketId, gameProvider.playerName);
    final inLobby = me?.inLobby ?? false;

    if (room == null || room.status == 'LOBBY' || (room.status == 'GAMEOVER' && inLobby)) {
      _ensureCountdownTicker(false);
      if (!_isNavigating) {
        _isNavigating = true;
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted) return;
          Navigator.pushReplacement(
            context,
            MaterialPageRoute(
              builder: (_) => room == null ? const LandingScreen() : const LobbyScreen(),
            ),
          );
        });
      }
      return const SizedBox();
    }

    _ensureCountdownTicker(room.phaseDeadline != null && room.status == 'PLAYING');
    final remaining = gameProvider.remainingSeconds;
    final isHost = me?.isHost ?? false;

    Widget content;
    String title;
    switch (room.phase) {
      case 'DESCRIPTION':
        title = 'DESCRIBE YOUR WORD';
        content = _buildDescriptionPhase(context, gameProvider, me);
        break;
      case 'DISCUSSION':
        title = 'PRE-VOTE DISCUSSION';
        content = _buildDiscussionPhase(context, gameProvider, me);
        break;
      case 'VOTING':
        title = 'VOTE TO ELIMINATE';
        content = _buildVotingPhase(context, gameProvider, me);
        break;
      case 'GLITCH_GUESS':
        title = 'THE gLiTcH LAST GUESS';
        content = _buildGlitchGuessPhase(context, gameProvider, me);
        break;
      case 'GAMEOVER':
        title = 'MISSION REPORT';
        content = _buildGameOver(context, gameProvider);
        break;
      default:
        title = room.status == 'GAMEOVER' ? 'MISSION REPORT' : 'ROUND TRANSITION';
        content = room.status == 'GAMEOVER'
            ? _buildGameOver(context, gameProvider)
            : _buildChatHistory(gameProvider);
    }

    final showVotingResultOverlay =
        elimInfo != null && room.phase != 'GLITCH_GUESS' && effectiveGameResult == null;

    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: AppBar(
        title: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(title, style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 6,
                  height: 6,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: gameProvider.isConnected ? Colors.green : Colors.red,
                  ),
                ),
                const SizedBox(width: 4),
                Text(
                  gameProvider.isConnected ? '${gameProvider.latency}ms' : 'Offline',
                  style: const TextStyle(fontSize: 10, color: Colors.white54),
                ),
              ],
            ),
          ],
        ),
        backgroundColor: AppTheme.background,
        surfaceTintColor: Colors.transparent,
        scrolledUnderElevation: 0,
        elevation: 0,
        centerTitle: true,
        leading: isHost
            ? IconButton(
                icon: const Icon(Icons.close, color: Colors.red),
                onPressed: () {
                  showDialog(
                    context: context,
                    builder: (_) => AlertDialog(
                      backgroundColor: AppTheme.surface,
                      title: const Text('End Game?', style: TextStyle(color: Colors.white)),
                      content: const Text('This will end the game for everyone.',
                          style: TextStyle(color: Colors.white70)),
                      actions: [
                        TextButton(
                            onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
                        TextButton(
                          onPressed: () {
                            gameProvider.endGame();
                            Navigator.pop(context);
                          },
                          child: const Text('END GAME', style: TextStyle(color: Colors.red)),
                        ),
                      ],
                    ),
                  );
                },
              )
            : null,
        actions: [
          IconButton(
            tooltip: gameProvider.sfxMuted ? 'Unmute SFX' : 'Mute SFX',
            icon: Icon(
              gameProvider.sfxMuted ? Icons.volume_off : Icons.volume_up,
              color: gameProvider.sfxMuted ? Colors.redAccent : Colors.white70,
              size: 20,
            ),
            onPressed: () => gameProvider.toggleSfxMute(),
          ),
          IconButton(
            tooltip: gameProvider.ttsMuted ? 'Unmute TTS' : 'Mute TTS',
            icon: Icon(
              gameProvider.ttsMuted ? Icons.voice_over_off : Icons.record_voice_over,
              color: gameProvider.ttsMuted ? Colors.redAccent : Colors.white70,
              size: 20,
            ),
            onPressed: () => gameProvider.toggleTtsMute(),
          ),
          IconButton(
            tooltip: 'Players',
            icon: const Icon(Icons.group, size: 20),
            onPressed: () => _showPlayersSheet(context, gameProvider, me),
          ),
          if (!(me?.isSpectator ?? false))
            IconButton(
              icon: const Icon(Icons.info_outline, size: 20),
              onPressed: () => _showRoleDialog(context, gameProvider),
            ),
          IconButton(
            icon: const Icon(Icons.exit_to_app, color: Colors.white70, size: 20),
            onPressed: () {
              showDialog(
                context: context,
                builder: (c) => AlertDialog(
                  backgroundColor: AppTheme.surface,
                  title: const Text('Leave Game?', style: TextStyle(color: Colors.white)),
                  content: const Text('Are you sure you want to leave the running game?',
                      style: TextStyle(color: Colors.white70)),
                  actions: [
                    TextButton(onPressed: () => Navigator.pop(c), child: const Text('Cancel')),
                    TextButton(
                      onPressed: () {
                        Navigator.pop(c);
                        gameProvider.leaveRoom();
                      },
                      child: const Text('Leave', style: TextStyle(color: Colors.red)),
                    ),
                  ],
                ),
              );
            },
          ),
        ],
      ),
      body: Stack(
        children: [
          SafeArea(
            child: Column(
              children: [
                if (gameProvider.errorMessage != null)
                  Container(
                    width: double.infinity,
                    margin: const EdgeInsets.fromLTRB(16, 6, 16, 4),
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                    decoration: BoxDecoration(
                      color: Colors.redAccent.withValues(alpha: 0.18),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: Colors.redAccent.withValues(alpha: 0.5)),
                    ),
                    child: Row(
                      children: [
                        const Icon(Icons.error_outline, color: Colors.redAccent, size: 18),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            gameProvider.errorMessage!,
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                        IconButton(
                          tooltip: 'Dismiss error',
                          padding: EdgeInsets.zero,
                          constraints: const BoxConstraints(minWidth: 28, minHeight: 28),
                          icon: const Icon(Icons.close, color: Colors.white70, size: 18),
                          onPressed: gameProvider.clearError,
                        ),
                      ],
                    ),
                  ),
                // Top Bar: Round, Player Name/Avatar, Alive Count, & Timer
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        'ROUND ${room.round}',
                        style: const TextStyle(color: AppTheme.primary, fontWeight: FontWeight.bold),
                      ),
                      Row(
                        children: [
                          Text(me?.avatarDisplay ?? '👤', style: const TextStyle(fontSize: 16)),
                          const SizedBox(width: 4),
                          Text(
                            me?.name ?? gameProvider.playerName,
                            style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold),
                          ),
                          if (me?.isSpectator ?? false) ...[
                            const SizedBox(width: 6),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                              decoration: BoxDecoration(
                                color: Colors.amber.withValues(alpha: 0.2),
                                borderRadius: BorderRadius.circular(8),
                              ),
                              child: const Text('SPECTATOR',
                                  style: TextStyle(
                                      color: Colors.amber,
                                      fontSize: 9,
                                      fontWeight: FontWeight.bold)),
                            ),
                          ],
                        ],
                      ),
                      Row(
                        children: [
                          if (remaining != null) ...[
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                              decoration: BoxDecoration(
                                color: remaining <= 10
                                    ? Colors.red.withValues(alpha: 0.25)
                                    : AppTheme.surface,
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: Text(
                                '⏱️ ${remaining}s',
                                style: TextStyle(
                                  color: remaining <= 10 ? Colors.redAccent : AppTheme.primary,
                                  fontWeight: FontWeight.bold,
                                  fontSize: 12,
                                ),
                              ),
                            ),
                            const SizedBox(width: 8),
                          ],
                          Text(
                            '${room.alivePlayers.length} Alive',
                            style: const TextStyle(color: Colors.white70),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),

                if (remaining != null && (room.timerDuration ?? 0) > 0)
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 2),
                    child: LinearProgressIndicator(
                      value: (remaining / room.timerDuration!).clamp(0.0, 1.0),
                      minHeight: 3,
                      backgroundColor: Colors.white12,
                      valueColor: AlwaysStoppedAnimation<Color>(
                        remaining <= 10 ? Colors.redAccent : AppTheme.primary,
                      ),
                    ),
                  ),

                // Spectator Banner (F15)
                if (me?.isSpectator ?? false)
                  Container(
                    width: double.infinity,
                    margin: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                    decoration: BoxDecoration(
                      color: Colors.amber.withValues(alpha: 0.15),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: Colors.amber.withValues(alpha: 0.4)),
                    ),
                    child: const Text(
                      '👁️ SPECTATING — Queued to join automatically next match!',
                      textAlign: TextAlign.center,
                      style: TextStyle(color: Colors.amber, fontSize: 12, fontWeight: FontWeight.w600),
                    ),
                  ),

                // Re-roll button for Host whenever phase != GAMEOVER and phase != GLITCH_GUESS
                if (room.phase != 'GAMEOVER' &&
                    room.phase != 'GLITCH_GUESS' &&
                    room.status == 'PLAYING' &&
                    isHost)
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: Align(
                      alignment: Alignment.centerRight,
                      child: TextButton.icon(
                        onPressed: () => _confirmReroll(context, gameProvider),
                        icon: const Icon(Icons.refresh, size: 16, color: Colors.orange),
                        label: const Text('Re-roll Words',
                            style: TextStyle(color: Colors.orange, fontSize: 12)),
                      ),
                    ),
                  ),

                Expanded(child: content),
              ],
            ),
          ),

          // Voting Result / Elimination Popup Overlay (F9 Ballot Reveal)
          if (showVotingResultOverlay)
            Container(
              color: Colors.black.withValues(alpha: 0.88),
              child: Center(
                child: Container(
                  margin: const EdgeInsets.all(24),
                  padding: const EdgeInsets.all(20),
                  decoration: BoxDecoration(
                    color: AppTheme.surface,
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: Colors.white24),
                  ),
                  child: SingleChildScrollView(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          elimInfo['result'] == 'Tie'
                              ? 'TIE - NO ELIMINATION'
                              : elimInfo['result'] == 'Skipped'
                                  ? 'VOTE SKIPPED'
                                  : 'ELIMINATED',
                          style: const TextStyle(
                              fontSize: 22, fontWeight: FontWeight.bold, color: Colors.white),
                        ),
                        if (elimInfo['eliminated'] != null) ...[
                          const SizedBox(height: 12),
                          const Text('💀', style: TextStyle(fontSize: 44)),
                          const SizedBox(height: 6),
                          Text(
                            elimInfo['eliminated']['name']?.toString() ?? '',
                            style: const TextStyle(
                                fontSize: 20, fontWeight: FontWeight.bold, color: Colors.red),
                          ),
                          Text(
                            'was ${_getRoleDisplayName(elimInfo['eliminated']['role']?.toString() ?? 'Unknown')}',
                            style: const TextStyle(color: Colors.white70),
                          ),
                        ],
                        if (elimInfo['ballots'] is List && (elimInfo['ballots'] as List).isNotEmpty) ...[
                          const SizedBox(height: 16),
                          const Text(
                            'BALLOT REVEAL',
                            style: TextStyle(
                                color: AppTheme.primary,
                                fontSize: 11,
                                fontWeight: FontWeight.bold,
                                letterSpacing: 1.2),
                          ),
                          const SizedBox(height: 8),
                          ...(elimInfo['ballots'] as List).map((b) => Padding(
                                padding: const EdgeInsets.symmetric(vertical: 2),
                                child: Text(
                                  '${b['voterName']} ➔ ${b['targetName']}',
                                  style: const TextStyle(color: Colors.white70, fontSize: 13),
                                ),
                              )),
                        ],
                        const SizedBox(height: 14),
                        const Text('Next round starting soon...',
                            style: TextStyle(color: Colors.white38, fontSize: 12)),
                      ],
                    ),
                  ),
                ),
              ),
            ),

          // Floating Reactions Layer
          ...gameProvider.reactions.map((r) => Positioned(
                bottom: 80,
                left: (r['left'] as int).toDouble(),
                child: Text(r['emoji'] ?? '🔥', style: const TextStyle(fontSize: 32))
                    .animate()
                    .fadeIn()
                    .slideY(begin: 0, end: -2, duration: 1500.ms)
                    .fadeOut(delay: 1000.ms),
              )),

          // Game Over Overlay
          if (effectiveGameResult != null)
            _buildGameOverOverlay(context, gameProvider, room, effectiveGameResult, isHost),
        ],
      ),
    );
  }

  void _confirmReroll(BuildContext context, GameProvider provider) {
    showDialog(
      context: context,
      builder: (c) => AlertDialog(
        backgroundColor: AppTheme.surface,
        title: const Text('Re-roll Words?', style: TextStyle(color: Colors.white)),
        content: const Text(
          'This will deal new words and restart Round 1 with current roles.',
          style: TextStyle(color: Colors.white70),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c), child: const Text('Cancel')),
          TextButton(
            onPressed: () {
              Navigator.pop(c);
              provider.reshuffleWords();
            },
            child: const Text('RE-ROLL', style: TextStyle(color: Colors.orange)),
          ),
        ],
      ),
    );
  }

  void _showPlayersSheet(BuildContext context, GameProvider provider, Player? me) {
    showModalBottomSheet(
      context: context,
      backgroundColor: AppTheme.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (sheetCtx) => ChangeNotifierProvider<GameProvider>.value(
        value: provider,
        child: Consumer<GameProvider>(
          builder: (ctx, liveProvider, _) {
            final room = liveProvider.room;
            if (room == null) return const SizedBox.shrink();
            final liveMe = room.findMe(liveProvider.socketId, liveProvider.playerName) ?? me;
            final isHost = liveMe?.isHost ?? false;

            return SafeArea(
              child: ListView(
                shrinkWrap: true,
                padding: const EdgeInsets.all(16),
                children: [
                  const Text(
                    'AGENTS IN MISSION',
                    textAlign: TextAlign.center,
                    style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 16),
                  ),
                  const SizedBox(height: 12),
                  ...room.players.map((p) {
                    final isSelf = liveMe != null && p.id == liveMe.id;
                    final isTyping = liveProvider.typingPlayers.containsKey(p.id);
                    final isDisconnectedActive = !p.isSpectator && !p.isConnected && !p.isEliminated;
                    final isElim = !p.isSpectator && (p.isEliminated || (!p.isAlive && p.isConnected));
                    return ListTile(
                      leading: Text(p.avatarDisplay, style: const TextStyle(fontSize: 24)),
                      title: Text(
                        '${p.name}${isSelf ? " (You)" : ""}',
                        style: TextStyle(
                          color: (p.isAlive || p.isSpectator) && p.isConnected
                              ? Colors.white
                              : Colors.white38,
                          decoration: isElim ? TextDecoration.lineThrough : null,
                        ),
                      ),
                      subtitle: Text(
                        p.isSpectator
                            ? (p.isConnected ? 'Spectator' : 'Spectator • Disconnected')
                            : (isDisconnectedActive
                                ? 'Disconnected'
                                : (isElim
                                    ? 'Eliminated'
                                    : (isTyping
                                        ? '✍️ typing...'
                                        : (p.isHost ? 'Host • Alive' : 'Alive')))),
                        style: TextStyle(
                          color: isDisconnectedActive
                              ? Colors.amber
                              : (isTyping ? AppTheme.primary : Colors.white54),
                          fontSize: 12,
                        ),
                      ),
                      trailing: (isHost && !isSelf)
                          ? Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                if (!p.isSpectator)
                                  IconButton(
                                    tooltip: 'Transfer Host',
                                    icon: const Icon(Icons.star_outline, color: Colors.amber),
                                    onPressed: () {
                                      Navigator.pop(sheetCtx);
                                      _confirmGameHostAction(
                                        context,
                                        title: 'Transfer Host?',
                                        message: 'Make ${p.name} the new host?',
                                        confirmLabel: 'TRANSFER',
                                        onConfirm: () => liveProvider.transferHost(p.id),
                                      );
                                    },
                                  ),
                                IconButton(
                                  tooltip: 'Kick Player',
                                  icon: const Icon(Icons.person_remove, color: Colors.redAccent),
                                  onPressed: () {
                                    Navigator.pop(sheetCtx);
                                    _confirmGameHostAction(
                                      context,
                                      title: 'Kick ${p.name}?',
                                      message: 'Remove ${p.name} from this match?',
                                      confirmLabel: 'KICK',
                                      onConfirm: () => liveProvider.kickPlayer(p.id),
                                    );
                                  },
                                ),
                              ],
                            )
                          : null,
                    );
                  }),
                ],
              ),
            );
          },
        ),
      ),
    );
  }

  void _confirmGameHostAction(
    BuildContext context, {
    required String title,
    required String message,
    required String confirmLabel,
    required VoidCallback onConfirm,
  }) {
    showDialog(
      context: context,
      builder: (c) => AlertDialog(
        backgroundColor: AppTheme.surface,
        title: Text(title, style: const TextStyle(color: Colors.white)),
        content: Text(message, style: const TextStyle(color: Colors.white70)),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c), child: const Text('Cancel')),
          TextButton(
            onPressed: () {
              Navigator.pop(c);
              onConfirm();
            },
            child: Text(confirmLabel, style: const TextStyle(color: Colors.redAccent)),
          ),
        ],
      ),
    );
  }

  Widget _buildGameOverOverlay(
    BuildContext context,
    GameProvider gameProvider,
    Room room,
    Map<String, dynamic> effectiveGameResult,
    bool isHost,
  ) {
    final rawRoles = (effectiveGameResult['allRoles'] as List?) ?? [];
    final activeRoles = rawRoles.where((p) => p['isSpectator'] != true).toList();
    final spectators = rawRoles.where((p) => p['isSpectator'] == true).toList();
    final displayList = [...activeRoles, ...spectators];
    final wordPair = effectiveGameResult['wordPair'] as List? ?? room.wordPair;
    final scoreboard = (effectiveGameResult['scoreboard'] as List?) ?? room.scoreboard;
    final glitchGuess = effectiveGameResult['glitchGuess'] as Map? ?? room.glitchGuess;

    return Container(
      color: Colors.black.withValues(alpha: 0.92),
      child: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            children: [
              Text(
                _getWinnerDisplayName(effectiveGameResult['winners']?.toString()),
                textAlign: TextAlign.center,
                style: const TextStyle(
                  fontSize: 28,
                  fontWeight: FontWeight.bold,
                  color: Colors.amber,
                ),
              ).animate().scale(duration: 300.ms),
              const SizedBox(height: 6),
              Text(
                _getVictoryCaption(effectiveGameResult['winners']?.toString()),
                style: const TextStyle(
                    color: Colors.white70, fontSize: 13, fontStyle: FontStyle.italic),
                textAlign: TextAlign.center,
              ),
              if (wordPair != null && wordPair.length >= 2) ...[
                const SizedBox(height: 8),
                Text(
                  'Words: ${wordPair[0]}  /  ${wordPair[1]}',
                  style: const TextStyle(color: AppTheme.primary, fontWeight: FontWeight.bold),
                ),
              ],
              if (glitchGuess != null) ...[
                const SizedBox(height: 8),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  decoration: BoxDecoration(
                    color: (glitchGuess['correct'] == true
                            ? Colors.green
                            : AppTheme.mrWhite)
                        .withValues(alpha: 0.16),
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(
                      color: (glitchGuess['correct'] == true
                              ? Colors.green
                              : AppTheme.mrWhite)
                          .withValues(alpha: 0.5),
                    ),
                  ),
                  child: Text(
                    () {
                      final gName = glitchGuess['playerName']?.toString() ?? 'The gLiTcH';
                      final gText = (glitchGuess['guess']?.toString() ?? '').trim();
                      final ok = glitchGuess['correct'] == true;
                      if (ok) return '⚡ $gName guessed "$gText" — CORRECT!';
                      if (gText.isNotEmpty) return '⚡ $gName guessed "$gText" — MISSED';
                      return '⚡ $gName missed the final guess';
                    }(),
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w600),
                  ),
                ),
              ],
              const SizedBox(height: 14),
              Expanded(
                child: ListView(
                  children: [
                    ...displayList.map((player) {
                      final isSpectator = player['isSpectator'] == true;
                      final isPack = player['role'] == 'PACK';
                      return Container(
                        margin: const EdgeInsets.symmetric(vertical: 4),
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: AppTheme.surface.withValues(alpha: 0.6),
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Text(
                              player['name']?.toString() ?? '',
                              style: const TextStyle(
                                  fontWeight: FontWeight.bold, color: Colors.white, fontSize: 15),
                            ),
                            Column(
                              crossAxisAlignment: CrossAxisAlignment.end,
                              children: [
                                Text(
                                  isSpectator
                                      ? 'SPECTATOR'
                                      : _getRoleDisplayName(player['role']?.toString() ?? 'Unknown'),
                                  style: TextStyle(
                                    fontWeight: FontWeight.bold,
                                    color: isSpectator
                                        ? Colors.white54
                                        : (isPack ? Colors.green : Colors.red),
                                  ),
                                ),
                                if (!isSpectator)
                                  Text(
                                    player['word']?.toString() ?? '',
                                    style: const TextStyle(color: Colors.white54, fontSize: 12),
                                  ),
                              ],
                            ),
                          ],
                        ),
                      );
                    }),
                    if (scoreboard.isNotEmpty) ...[
                      const SizedBox(height: 14),
                      const Text(
                        'PARTY SCOREBOARD',
                        style: TextStyle(
                            color: AppTheme.primary,
                            fontSize: 12,
                            fontWeight: FontWeight.bold,
                            letterSpacing: 1.2),
                      ),
                      const SizedBox(height: 6),
                      ...scoreboard.map((entry) => Container(
                            margin: const EdgeInsets.symmetric(vertical: 3),
                            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                            decoration: BoxDecoration(
                              color: AppTheme.surface.withValues(alpha: 0.4),
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Text(
                                  '${Player.resolveAvatar(entry['avatar'])} ${entry['name']}',
                                  style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600),
                                ),
                                Text(
                                  '${entry['points']} pts • ${entry['wins']}W',
                                  style: const TextStyle(
                                      color: Colors.amber, fontWeight: FontWeight.bold),
                                ),
                              ],
                            ),
                          )),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 12),
              if (isHost) ...[
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton(
                    onPressed: () => gameProvider.rematch(),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppTheme.primary,
                      padding: const EdgeInsets.symmetric(vertical: 14),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(32)),
                    ),
                    child: const Text('⚡ INSTANT REMATCH',
                        style: TextStyle(fontWeight: FontWeight.bold)),
                  ),
                ),
                const SizedBox(height: 8),
              ],
              SizedBox(
                width: double.infinity,
                child: ElevatedButton(
                  onPressed: () => gameProvider.returnToLobby(room.id),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: Colors.white,
                    foregroundColor: Colors.black,
                    padding: const EdgeInsets.symmetric(vertical: 14),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(32)),
                  ),
                  child: const Text('RETURN TO LOBBY', style: TextStyle(fontWeight: FontWeight.bold)),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  void _showReactionPicker(BuildContext context, GameProvider provider) {
    final emojis = ['😂', '🤔', '😡', '👏', '👻', '👎', '❤️', '🔥'];
    showModalBottomSheet(
      context: context,
      backgroundColor: AppTheme.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (sheetCtx) => Padding(
        padding: const EdgeInsets.all(24),
        child: Wrap(
          alignment: WrapAlignment.center,
          spacing: 16,
          runSpacing: 16,
          children: emojis
              .map((emoji) => GestureDetector(
                    onTap: () {
                      provider.sendReaction(emoji);
                      Navigator.pop(sheetCtx);
                    },
                    child: Text(emoji, style: const TextStyle(fontSize: 32)),
                  ))
              .toList(),
        ),
      ),
    );
  }

  Widget _buildChatHistory(GameProvider provider) {
    final room = provider.room!;
    return ListView(
      controller: _scrollController,
      clipBehavior: Clip.hardEdge,
      padding: const EdgeInsets.symmetric(horizontal: 16),
      children: [
        const SizedBox(height: 8),
        ...room.previousRounds.asMap().entries.map((entry) {
          final roundIdx = entry.key;
          final roundDescs = entry.value;
          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Row(
                  children: [
                    const Expanded(child: Divider(color: Colors.white24)),
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                      child: Text(
                        'ROUND ${roundIdx + 1}',
                        style: const TextStyle(
                            color: Colors.white38, fontSize: 10, fontWeight: FontWeight.bold),
                      ),
                    ),
                    const Expanded(child: Divider(color: Colors.white24)),
                  ],
                ),
              ),
              ...roundDescs.map((desc) => Container(
                    margin: const EdgeInsets.only(bottom: 8),
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: AppTheme.surface.withValues(alpha: 0.5),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Row(
                      children: [
                        Text('${desc['name']}:',
                            style: const TextStyle(
                                fontWeight: FontWeight.bold, color: Colors.white54)),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text('${desc['text']}',
                              style: const TextStyle(color: Colors.white54)),
                        ),
                      ],
                    ),
                  )),
            ],
          );
        }),
        if (room.previousRounds.isNotEmpty && room.descriptions.isNotEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 8),
            child: Row(
              children: [
                Expanded(child: Divider(color: AppTheme.primary.withValues(alpha: 0.5))),
                const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 8),
                  child: Text(
                    'CURRENT ROUND',
                    style: TextStyle(
                        color: AppTheme.primary, fontSize: 10, fontWeight: FontWeight.bold),
                  ),
                ),
                Expanded(child: Divider(color: AppTheme.primary.withValues(alpha: 0.5))),
              ],
            ),
          ),
        if (room.descriptions.isEmpty && room.previousRounds.isEmpty)
          const Padding(
            padding: EdgeInsets.all(24.0),
            child: Center(
              child: Text(
                'Mission log is empty...',
                style: TextStyle(color: Colors.white30, fontStyle: FontStyle.italic),
              ),
            ),
          ),
        ...room.descriptions.map((desc) => Container(
              margin: const EdgeInsets.only(bottom: 10),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: AppTheme.surface,
                borderRadius: BorderRadius.circular(8),
              ),
              child: Row(
                children: [
                  Text('${desc['name']}:',
                      style: const TextStyle(fontWeight: FontWeight.bold, color: AppTheme.primary)),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text('${desc['text']}', style: const TextStyle(color: Colors.white)),
                  ),
                ],
              ),
            ).animate().fadeIn().slideX(begin: 0.1)),
        if (provider.typingPlayers.isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Text(
              provider.typingPlayers.length == 1
                  ? '✍️ ${provider.typingPlayers.values.first} is typing...'
                  : '✍️ ${provider.typingPlayers.values.join(", ")} are typing...',
              style: const TextStyle(
                  color: AppTheme.primary, fontStyle: FontStyle.italic, fontSize: 13),
            ),
          ),
      ],
    );
  }

  Widget _buildDescriptionPhase(BuildContext context, GameProvider provider, Player? me) {
    final room = provider.room!;
    final currentPlayer = room.currentPlayer;
    final isSpectator = me?.isSpectator ?? false;
    final isHost = me?.isHost ?? false;
    final isMyTurn = (me?.isAlive ?? false) &&
        !isSpectator &&
        (currentPlayer?.id == provider.socketId ||
            (currentPlayer != null && currentPlayer.name == provider.playerName));

    return Column(
      children: [
        if (!isSpectator)
          SecretWordCard(
            key: ValueKey('${provider.myWord}:${provider.myRole}'),
            word: provider.myWord,
            role: provider.myRole,
            showRole: room.config.showRole,
          ),
        const Divider(color: Colors.white10),
        Expanded(child: _buildChatHistory(provider)),
        Container(
          padding: const EdgeInsets.all(20),
          decoration: const BoxDecoration(
            color: AppTheme.surface,
            borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
          ),
          child: isSpectator
              ? Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(
                      'Watching ${currentPlayer?.name ?? "next speaker"}...',
                      style: const TextStyle(color: Colors.white70),
                    ),
                    IconButton(
                      icon: const Icon(Icons.emoji_emotions_outlined, color: Colors.amber),
                      onPressed: () => _showReactionPicker(context, provider),
                    ),
                  ],
                )
              : isMyTurn
                  ? (room.config.verbalMode
                      ? Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Text(
                              '🎤 Speak your clue aloud to the room!',
                              style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold),
                            ),
                            const SizedBox(height: 12),
                            Row(
                              children: [
                                IconButton(
                                  icon: const Icon(Icons.emoji_emotions_outlined,
                                      color: Colors.white54),
                                  onPressed: () => _showReactionPicker(context, provider),
                                ),
                                Expanded(
                                  child: ElevatedButton.icon(
                                    onPressed: () => provider.advanceVerbalTurn(),
                                    icon: const Icon(Icons.check_circle),
                                    label: const Text('Done Speaking'),
                                  ),
                                ),
                              ],
                            ),
                          ],
                        )
                      : Row(
                          children: [
                            IconButton(
                              icon: const Icon(Icons.emoji_emotions_outlined,
                                  color: Colors.white54),
                              onPressed: () => _showReactionPicker(context, provider),
                            ),
                            Expanded(
                              child: TextField(
                                controller: _descController,
                                maxLength: 200,
                                style: const TextStyle(color: Colors.white),
                                onChanged: provider.onClueInputChanged,
                                onSubmitted: (val) {
                                  if (val.trim().isNotEmpty) {
                                    provider.submitDescription(val.trim());
                                    _descController.clear();
                                  }
                                },
                                decoration: const InputDecoration(
                                  hintText: 'Describe...',
                                  counterText: '',
                                  filled: true,
                                  fillColor: Colors.black26,
                                  border: OutlineInputBorder(
                                    borderRadius: BorderRadius.all(Radius.circular(24)),
                                  ),
                                  contentPadding:
                                      EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                                ),
                              ),
                            ),
                            IconButton(
                              icon: const Icon(Icons.arrow_upward, color: AppTheme.primary),
                              onPressed: () {
                                if (_descController.text.trim().isNotEmpty) {
                                  provider.submitDescription(_descController.text.trim());
                                  _descController.clear();
                                }
                              },
                            ),
                          ],
                        ))
                  : Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        const CircularProgressIndicator.adaptive(),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Text(
                            'Waiting for ${currentPlayer?.name ?? "speaker"}...',
                            style: const TextStyle(color: Colors.white70),
                          ),
                        ),
                        if (room.config.verbalMode && isHost)
                          TextButton(
                            onPressed: () => provider.advanceVerbalTurn(),
                            child: const Text('Next Speaker'),
                          ),
                        IconButton(
                          icon: const Icon(Icons.emoji_emotions_outlined, color: Colors.white54),
                          onPressed: () => _showReactionPicker(context, provider),
                        ),
                      ],
                    ),
        ),
      ],
    );
  }

  Widget _buildDiscussionPhase(BuildContext context, GameProvider provider, Player? me) {
    final room = provider.room!;
    final isSpectator = me?.isSpectator ?? false;
    final isAlive = me?.isAlive ?? false;
    final isHost = me?.isHost ?? false;
    final myId = me?.id ?? provider.socketId;
    final isReady = myId != null && room.readyToVote.contains(myId);

    return Column(
      children: [
        if (!isSpectator)
          SecretWordCard(
            key: ValueKey('${provider.myWord}:${provider.myRole}'),
            word: provider.myWord,
            role: provider.myRole,
            showRole: room.config.showRole,
            compact: true,
          ),
        Container(
          width: double.infinity,
          margin: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: AppTheme.primary.withValues(alpha: 0.15),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: AppTheme.primary.withValues(alpha: 0.4)),
          ),
          child: Text(
            '🗣️ DISCUSSION — Voting Locked (${room.readyToVote.length}/${room.alivePlayers.length} Ready)',
            textAlign: TextAlign.center,
            style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 13),
          ),
        ),
        Expanded(child: _buildChatHistory(provider)),
        Container(
          padding: const EdgeInsets.all(16),
          decoration: const BoxDecoration(
            color: AppTheme.surface,
            borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (isAlive && !isSpectator)
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton.icon(
                    onPressed: () => provider.toggleReadyVote(),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: isReady ? Colors.green : AppTheme.primary,
                    ),
                    icon: Icon(isReady ? Icons.check_circle : Icons.how_to_vote),
                    label: Text(isReady ? '✓ Ready to Vote (Tap to Undo)' : 'Ready to Vote'),
                  ),
                ),
              if (isHost) ...[
                const SizedBox(height: 8),
                SizedBox(
                  width: double.infinity,
                  child: OutlinedButton(
                    onPressed: () => provider.forceStartVote(),
                    child: const Text('Start Vote Now'),
                  ),
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildVotingPhase(BuildContext context, GameProvider provider, Player? me) {
    final room = provider.room!;
    final isSpectator = me?.isSpectator ?? false;
    final myVoterId = me?.id ?? provider.socketId;
    final hasVoted = myVoterId != null &&
        (room.votes.containsKey(myVoterId) || provider.myConfirmedVoteTarget != null);
    final mySelectedTarget = provider.myConfirmedVoteTarget ??
        (myVoterId != null ? room.votes[myVoterId] : null);
    final votablePlayers = room.activePlayers;

    return Column(
      children: [
        if (!isSpectator)
          SecretWordCard(
            key: ValueKey('${provider.myWord}:${provider.myRole}'),
            word: provider.myWord,
            role: provider.myRole,
            showRole: room.config.showRole,
            compact: true,
          ),
        Expanded(
          flex: 1,
          child: Container(
            color: AppTheme.background,
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16.0, vertical: 8.0),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text('Who is the Sigma?',
                          style: TextStyle(color: Colors.white70, fontWeight: FontWeight.bold)),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                        decoration: BoxDecoration(
                          color: AppTheme.surface,
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: Text(
                          '${room.votes.length}/${room.alivePlayers.length} Voted',
                          style: const TextStyle(
                              color: AppTheme.primary, fontWeight: FontWeight.bold, fontSize: 12),
                        ),
                      ),
                    ],
                  ),
                ),
                Expanded(
                  child: GridView.builder(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                      crossAxisCount: 2,
                      crossAxisSpacing: 12,
                      mainAxisSpacing: 12,
                      childAspectRatio: 1.05,
                    ),
                    itemCount: votablePlayers.length,
                    itemBuilder: (context, index) {
                      final player = votablePlayers[index];
                      final isSelected = hasVoted && mySelectedTarget == player.id;

                      if (!player.isAlive) {
                        final isDisconnected = !player.isConnected && !player.isEliminated;
                        return Opacity(
                          opacity: 0.5,
                          child: Container(
                            decoration: BoxDecoration(
                                color: Colors.black26, borderRadius: BorderRadius.circular(12)),
                            alignment: Alignment.center,
                            child: Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                Text(player.avatarDisplay, style: const TextStyle(fontSize: 38)),
                                Text(
                                  player.name,
                                  style: TextStyle(
                                    color: Colors.white70,
                                    decoration: isDisconnected ? null : TextDecoration.lineThrough,
                                  ),
                                ),
                                Text(
                                  isDisconnected ? 'DISCONNECTED' : 'ELIMINATED',
                                  style: TextStyle(
                                    color: isDisconnected ? Colors.amber : Colors.red,
                                    fontSize: 10,
                                    fontWeight: FontWeight.bold,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        );
                      }

                      final canVote = !hasVoted &&
                          (me?.isAlive ?? false) &&
                          !isSpectator &&
                          player.id != myVoterId;

                      return GestureDetector(
                        onTap: canVote ? () => provider.submitVote(player.id) : null,
                        child: Container(
                          decoration: BoxDecoration(
                            color: isSelected
                                ? AppTheme.primary.withValues(alpha: 0.2)
                                : AppTheme.surface,
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(
                              color: isSelected ? AppTheme.primary : Colors.transparent,
                              width: 2,
                            ),
                          ),
                          child: Column(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              Text(player.avatarDisplay, style: const TextStyle(fontSize: 40)),
                              const SizedBox(height: 8),
                              Text(player.name,
                                  style: const TextStyle(
                                      color: Colors.white, fontWeight: FontWeight.bold)),
                              if (room.votes.containsKey(player.id))
                                Container(
                                  margin: const EdgeInsets.only(top: 4),
                                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                                  decoration: BoxDecoration(
                                    color: Colors.green.withValues(alpha: 0.2),
                                    borderRadius: BorderRadius.circular(8),
                                  ),
                                  child: const Text('✓ VOTED',
                                      style: TextStyle(
                                          color: Colors.green,
                                          fontSize: 10,
                                          fontWeight: FontWeight.bold)),
                                ),
                            ],
                          ),
                        ).animate().scale(duration: 200.ms),
                      );
                    },
                  ),
                ),
                if (!hasVoted && (me?.isAlive ?? false) && !isSpectator)
                  Padding(
                    padding: const EdgeInsets.all(8.0),
                    child: SizedBox(
                      width: double.infinity,
                      child: OutlinedButton(
                        onPressed: () => provider.submitVote('SKIP'),
                        style: OutlinedButton.styleFrom(
                          side: const BorderSide(color: Colors.grey),
                          padding: const EdgeInsets.symmetric(vertical: 12),
                        ),
                        child: const Text('SKIP VOTE', style: TextStyle(color: Colors.grey)),
                      ),
                    ),
                  ),
                if (me != null && !me.isAlive && !isSpectator)
                  Container(
                    padding: const EdgeInsets.all(8),
                    color: Colors.red.withValues(alpha: 0.2),
                    width: double.infinity,
                    child: const Text(
                      'YOU ARE ELIMINATED',
                      textAlign: TextAlign.center,
                      style: TextStyle(color: Colors.red, fontSize: 12),
                    ),
                  ),
              ],
            ),
          ),
        ),
        const Divider(height: 1, thickness: 1, color: Colors.white24),
        Expanded(
          flex: 1,
          child: Container(
            color: AppTheme.background,
            child: Column(
              children: [
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 16),
                  color: AppTheme.surface,
                  child: const Text(
                    'MISSION LOG',
                    style:
                        TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: Colors.white54),
                  ),
                ),
                Expanded(child: _buildChatHistory(provider)),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildGlitchGuessPhase(BuildContext context, GameProvider provider, Player? me) {
    final room = provider.room!;
    final guessState = provider.glitchGuessPrompt ?? room.glitchGuessState;
    final guessingId = guessState?['playerId']?.toString();
    final guessingName = guessState?['playerName']?.toString() ?? 'The gLiTcH';
    final isPaused = guessState?['paused'] == true || (room.glitchGuessState?['paused'] == true);
    final remaining = provider.remainingSeconds;
    final isMeGuessing = (me != null && guessingId == me.id) ||
        (guessingId != null && guessingId == provider.socketId);
    final isHost = me?.isHost ?? false;

    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Container(
          padding: const EdgeInsets.all(24),
          decoration: BoxDecoration(
            color: AppTheme.surface,
            borderRadius: BorderRadius.circular(20),
            border: Border.all(color: AppTheme.mrWhite.withValues(alpha: 0.6)),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text('⚡ SYSTEM OVERRIDE',
                  style: TextStyle(color: AppTheme.mrWhite, fontWeight: FontWeight.bold, fontSize: 14)),
              const SizedBox(height: 10),
              Text(
                isPaused
                    ? '$guessingName (The gLiTcH) disconnected — waiting for reconnect...'
                    : (isMeGuessing
                        ? 'You are The gLiTcH! Guess The Pack word to steal victory!'
                        : '$guessingName (The gLiTcH) is making their final guess...'),
                textAlign: TextAlign.center,
                style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold),
              ),
              if (isPaused) ...[
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  decoration: BoxDecoration(
                    color: Colors.amber.withValues(alpha: 0.16),
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: Colors.amber.withValues(alpha: 0.5)),
                  ),
                  child: Text(
                    '⏸️ Grace window: ${remaining ?? 30}s remaining to reconnect',
                    style: const TextStyle(
                      color: Colors.amber,
                      fontWeight: FontWeight.bold,
                      fontSize: 13,
                    ),
                  ),
                ),
              ],
              const SizedBox(height: 20),
              if (isMeGuessing && !isPaused) ...[
                TextField(
                  controller: _glitchGuessController,
                  style: const TextStyle(color: Colors.white),
                  onSubmitted: (val) {
                    final guess = val.trim();
                    if (guess.isNotEmpty) {
                      provider.submitGlitchGuess(guess);
                      _glitchGuessController.clear();
                    }
                  },
                  decoration: const InputDecoration(
                    labelText: 'The Pack Secret Word',
                    labelStyle: TextStyle(color: Colors.white70),
                    filled: true,
                    fillColor: Colors.black26,
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 16),
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton(
                    onPressed: () {
                      final guess = _glitchGuessController.text.trim();
                      if (guess.isNotEmpty) {
                        provider.submitGlitchGuess(guess);
                        _glitchGuessController.clear();
                      }
                    },
                    child: const Text('SUBMIT GUESS'),
                  ),
                ),
              ],
              if (isHost && (room.config.glitchGuessTimerSeconds == 0 || isPaused)) ...[
                const SizedBox(height: 12),
                TextButton(
                  onPressed: () => provider.skipGlitchGuess(),
                  child: Text(
                    isPaused ? 'End Guess Now (Skip Wait)' : 'Skip Guess',
                    style: const TextStyle(color: Colors.orange),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildGameOver(BuildContext context, GameProvider provider) {
    final room = provider.room!;
    final activePlayers = room.players.where((p) => !p.isSpectator).toList();
    final spectators = room.players.where((p) => p.isSpectator).toList();
    final displayPlayers = [...activePlayers, ...spectators];

    return Center(
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          const Text('MISSION ACCOMPLISHED',
              style: TextStyle(fontSize: 24, fontWeight: FontWeight.bold, color: AppTheme.primary)),
          const SizedBox(height: 20),
          ElevatedButton(
            onPressed: () => provider.returnToLobby(room.id),
            child: const Text('RETURN TO LOBBY'),
          ),
          const SizedBox(height: 20),
          Expanded(
            child: ListView.builder(
              padding: const EdgeInsets.all(16),
              itemCount: displayPlayers.length,
              itemBuilder: (context, index) {
                final p = displayPlayers[index];
                final isSpectator = p.isSpectator;
                return Card(
                  color: AppTheme.surface,
                  child: ListTile(
                    leading: Text(p.avatarDisplay, style: const TextStyle(fontSize: 24)),
                    title: Text(p.name,
                        style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
                    subtitle: Text(
                      isSpectator ? 'Queued for next match' : (p.word ?? 'Unknown'),
                      style: const TextStyle(color: Colors.white70),
                    ),
                    trailing: Text(
                      isSpectator ? 'SPECTATOR' : _getRoleDisplayName(p.role ?? 'Unknown'),
                      style: TextStyle(
                        fontWeight: FontWeight.bold,
                        color: isSpectator
                            ? Colors.white54
                            : (p.role == 'PACK' ? Colors.greenAccent : Colors.redAccent),
                      ),
                    ),
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }

  void _showRoleDialog(BuildContext context, GameProvider provider) {
    final canShowRole = (provider.room?.config.showRole ?? false) || provider.myRole == 'GLITCH';
    final roleText = canShowRole
        ? _getRoleDisplayName(provider.myRole ?? 'Unknown')
        : 'HIDDEN (Word Only)';
    showDialog(
      context: context,
      builder: (_) => AlertDialog(
        backgroundColor: AppTheme.surface,
        title: const Text('TOP SECRET', style: TextStyle(color: Colors.white)),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              'ROLE: $roleText',
              style:
                  const TextStyle(color: AppTheme.primary, fontWeight: FontWeight.bold, fontSize: 18),
            ),
            const SizedBox(height: 16),
            Text(
              'WORD: ${provider.myWord ?? "???"}',
              style: const TextStyle(color: Colors.white, fontSize: 24, fontWeight: FontWeight.bold),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Close')),
        ],
      ),
    );
  }
}
