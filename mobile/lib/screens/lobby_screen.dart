import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:provider/provider.dart';
import '../core/constants.dart';
import '../core/theme.dart';
import '../data/word_packs.dart';
import '../models/player.dart';
import '../models/room.dart';
import '../providers/game_provider.dart';
import '../widgets/qr_invite_dialog.dart';
import 'game_screen.dart';
import 'landing_screen.dart';

class LobbyScreen extends StatefulWidget {
  const LobbyScreen({super.key});

  @override
  State<LobbyScreen> createState() => _LobbyScreenState();
}

class _LobbyScreenState extends State<LobbyScreen> with WidgetsBindingObserver {
  bool _isNavigating = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      context.read<GameProvider>().requestSync();
    }
  }

  void _pushConfig(GameProvider provider, Room room, RoomConfig nextConfig) {
    final bounded = nextConfig.bounded(room.activePlayers.length);
    provider.updateConfig(bounded);
  }

  void _showAvatarPicker(BuildContext context, GameProvider provider) {
    showModalBottomSheet(
      context: context,
      backgroundColor: AppTheme.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (_) => _LobbyAvatarPickerSheet(provider: provider),
    );
  }

  void _showHostPlayerMenu(BuildContext context, GameProvider provider, Player target) {
    showModalBottomSheet(
      context: context,
      backgroundColor: AppTheme.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (sheetCtx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: Text(target.avatarDisplay, style: const TextStyle(fontSize: 24)),
              title: Text(target.name, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
              subtitle: const Text('Host Controls', style: TextStyle(color: Colors.white54)),
            ),
            const Divider(color: Colors.white12),
            if (!target.isSpectator)
              ListTile(
                leading: const Icon(Icons.star, color: Colors.amber),
                title: const Text('Transfer Host', style: TextStyle(color: Colors.white)),
                onTap: () {
                  Navigator.pop(sheetCtx);
                  _confirmHostAction(
                    context,
                    title: 'Transfer Host?',
                    message: 'Make ${target.name} the new host of this room?',
                    confirmLabel: 'TRANSFER',
                    confirmColor: Colors.amber,
                    onConfirm: () => provider.transferHost(target.id),
                  );
                },
              ),
            ListTile(
              leading: const Icon(Icons.person_remove, color: Colors.redAccent),
              title: const Text('Kick Player', style: TextStyle(color: Colors.redAccent)),
              onTap: () {
                Navigator.pop(sheetCtx);
                _confirmHostAction(
                  context,
                  title: 'Kick ${target.name}?',
                  message: 'Remove ${target.name} from the room?',
                  confirmLabel: 'KICK',
                  confirmColor: Colors.redAccent,
                  onConfirm: () => provider.kickPlayer(target.id),
                );
              },
            ),
          ],
        ),
      ),
    );
  }

  void _confirmHostAction(
    BuildContext context, {
    required String title,
    required String message,
    required String confirmLabel,
    required Color confirmColor,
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
            child: Text(confirmLabel, style: TextStyle(color: confirmColor)),
          ),
        ],
      ),
    );
  }

  void _showCustomWordPackDialog(
    BuildContext context,
    GameProvider provider,
    Room room,
  ) {
    showDialog(
      context: context,
      builder: (_) => _CustomWordPackDialog(
        initialPairs: room.config.customWords,
        savedPairs: provider.customWords,
        onSave: (pairs) async {
          await provider.saveCustomWords(pairs);
          _pushConfig(
            provider,
            room,
            room.config.copyWith(
              category: pairs.isNotEmpty ? 'CUSTOM' : room.config.category,
              customWords: pairs,
              customWordCount: pairs.length,
            ),
          );
        },
      ),
    );
  }

  Widget _buildTimerChips(
    String label,
    int currentValue,
    ValueChanged<int> onChanged,
  ) {
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: const TextStyle(color: Colors.white70, fontSize: 12)),
          const SizedBox(height: 4),
          Wrap(
            spacing: 6,
            children: AppConstants.timerOptions.map((sec) {
              final selected = currentValue == sec;
              return ChoiceChip(
                label: Text(sec == 0 ? 'Off' : '${sec}s'),
                selected: selected,
                selectedColor: AppTheme.primary,
                onSelected: (_) => onChanged(sec),
              );
            }).toList(),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final gameProvider = context.watch<GameProvider>();
    final room = gameProvider.room;
    final me = room?.findMe(gameProvider.socketId, gameProvider.playerName);

    // Navigation to GameScreen if game started or rejoining an active GAMEOVER screen
    if (!_isNavigating &&
        room != null &&
        (room.status == 'PLAYING' || (room.status == 'GAMEOVER' && !(me?.inLobby ?? false)))) {
      _isNavigating = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => const GameScreen()));
      });
    }

    // Back to Landing if room destroyed, kicked, or left
    if (room == null) {
      if (!_isNavigating) {
        _isNavigating = true;
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted) return;
          Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => const LandingScreen()));
        });
      }
      return const SizedBox();
    }

    final isHost = me?.isHost ?? false;
    final config = room.config.bounded(room.activePlayers.length);
    final maxImposters = RoomConfig.maxImpostersFor(room.activePlayers.length);
    final canStart = room.status == 'LOBBY';

    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: AppBar(
        title: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text('Lobby'),
            const SizedBox(width: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
              decoration: BoxDecoration(
                color: AppTheme.surface,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 7,
                    height: 7,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: gameProvider.isConnected ? Colors.green : Colors.red,
                    ),
                  ),
                  const SizedBox(width: 4),
                  Text(
                    gameProvider.isConnected ? '${gameProvider.latency}ms' : 'Offline',
                    style: const TextStyle(fontSize: 10, color: Colors.white70),
                  ),
                ],
              ),
            ),
          ],
        ),
        backgroundColor: Colors.transparent,
        elevation: 0,
        centerTitle: true,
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
            tooltip: 'QR Invite',
            icon: const Icon(Icons.qr_code_2, color: AppTheme.primary),
            onPressed: () {
              showDialog(
                context: context,
                builder: (_) => QrInviteDialog(
                  roomId: room.id,
                  serverUrl: gameProvider.serverUrl,
                ),
              );
            },
          ),
          IconButton(
            icon: const Icon(Icons.refresh, color: Colors.white70),
            onPressed: () {
              gameProvider.requestSync();
              ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(content: Text('Syncing data...'), duration: Duration(seconds: 1)),
              );
            },
          ),
          if (isHost)
            IconButton(
              icon: const Icon(Icons.delete_forever, color: Colors.red),
              tooltip: 'End Room',
              onPressed: () {
                showDialog(
                  context: context,
                  builder: (c) => AlertDialog(
                    backgroundColor: AppTheme.surface,
                    title: const Text('End Room?', style: TextStyle(color: Colors.white)),
                    content: const Text('This will disband the lobby for everyone.', style: TextStyle(color: Colors.white70)),
                    actions: [
                      TextButton(onPressed: () => Navigator.pop(c), child: const Text('Cancel')),
                      TextButton(
                        onPressed: () {
                          Navigator.pop(c);
                          gameProvider.endGame();
                        },
                        child: const Text('END ROOM', style: TextStyle(color: Colors.red)),
                      ),
                    ],
                  ),
                );
              },
            ),
          IconButton(
            key: const Key('exit_lobby_button'),
            icon: const Icon(Icons.exit_to_app, color: Colors.white70),
            tooltip: 'Leave Lobby',
            onPressed: () {
              showDialog(
                context: context,
                builder: (c) => AlertDialog(
                  backgroundColor: AppTheme.surface,
                  title: const Text('Leave Lobby?', style: TextStyle(color: Colors.white)),
                  content: const Text('Are you sure you want to leave?', style: TextStyle(color: Colors.white70)),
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
      body: Column(
        children: [
          if (gameProvider.errorMessage != null)
            Container(
              width: double.infinity,
              margin: const EdgeInsets.fromLTRB(16, 8, 16, 0),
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
          // Room Code & QR shortcut
          Container(
            margin: const EdgeInsets.fromLTRB(16, 8, 16, 8),
            padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
            decoration: BoxDecoration(
              color: AppTheme.surface,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: AppTheme.primary.withValues(alpha: 0.3)),
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('ROOM CODE', style: TextStyle(color: AppTheme.textMuted, fontSize: 11, letterSpacing: 1.5)),
                    GestureDetector(
                      onTap: () {
                        Clipboard.setData(ClipboardData(text: room.id));
                        ScaffoldMessenger.of(context).showSnackBar(
                          const SnackBar(content: Text('Room Code Copied!')),
                        );
                      },
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            room.id,
                            style: const TextStyle(fontSize: 28, fontWeight: FontWeight.bold, letterSpacing: 2, color: Colors.white),
                          ),
                          const SizedBox(width: 8),
                          const Icon(Icons.copy, size: 18, color: AppTheme.primary),
                        ],
                      ),
                    ),
                  ],
                ),
                ElevatedButton.icon(
                  onPressed: () {
                    showDialog(
                      context: context,
                      builder: (_) => QrInviteDialog(
                        roomId: room.id,
                        serverUrl: gameProvider.serverUrl,
                      ),
                    );
                  },
                  icon: const Icon(Icons.qr_code, size: 18),
                  label: const Text('QR Invite'),
                ),
              ],
            ),
          ).animate().fadeIn().scale(),

          // Players Grid
          Expanded(
            flex: isHost ? 4 : 5,
            child: GridView.builder(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                crossAxisCount: 3,
                crossAxisSpacing: 10,
                mainAxisSpacing: 10,
                childAspectRatio: 0.85,
              ),
              itemCount: room.players.length,
              itemBuilder: (context, index) {
                final player = room.players[index];
                final isMe = me != null && player.id == me.id;
                return GestureDetector(
                  onTap: () {
                    if (isMe) {
                      _showAvatarPicker(context, gameProvider);
                    } else if (isHost) {
                      _showHostPlayerMenu(context, gameProvider, player);
                    }
                  },
                  child: Container(
                    padding: const EdgeInsets.all(6),
                    decoration: BoxDecoration(
                      color: AppTheme.surface,
                      borderRadius: BorderRadius.circular(12),
                      border: player.isHost
                          ? Border.all(color: AppTheme.primary)
                          : (isMe ? Border.all(color: Colors.white30) : null),
                    ),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Text(player.avatarDisplay, style: const TextStyle(fontSize: 30)),
                        const SizedBox(height: 6),
                        Text(
                          isMe ? '${player.name} (You)' : player.name,
                          textAlign: TextAlign.center,
                          style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600, fontSize: 12),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                        if (player.isHost)
                          const Padding(
                            padding: EdgeInsets.only(top: 3),
                            child: Text('HOST', style: TextStyle(color: AppTheme.primary, fontSize: 10, fontWeight: FontWeight.bold)),
                          )
                        else if (player.isSpectator)
                          const Padding(
                            padding: EdgeInsets.only(top: 3),
                            child: Text('QUEUED', style: TextStyle(color: Colors.amber, fontSize: 10, fontWeight: FontWeight.bold)),
                          )
                        else if (isHost)
                          const Padding(
                            padding: EdgeInsets.only(top: 3),
                            child: Text('Manage', style: TextStyle(color: Colors.white38, fontSize: 9)),
                          )
                        else if (isMe)
                          const Padding(
                            padding: EdgeInsets.only(top: 3),
                            child: Text('Tap avatar', style: TextStyle(color: Colors.white38, fontSize: 9)),
                          ),
                        if (!player.isConnected)
                          const Padding(
                            padding: EdgeInsets.only(top: 2),
                            child: Text('DISCONNECTED', style: TextStyle(color: Colors.redAccent, fontSize: 9, fontWeight: FontWeight.bold)),
                          ),
                      ],
                    ),
                  ).animate().fadeIn(delay: (index * 40).ms).slideY(begin: 0.15),
                );
              },
            ),
          ),

          // Host Controls
          if (isHost)
            Expanded(
              flex: 6,
              child: Container(
                padding: const EdgeInsets.fromLTRB(20, 14, 20, 16),
                decoration: const BoxDecoration(
                  color: AppTheme.surface,
                  borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
                ),
                child: Column(
                  children: [
                    Expanded(
                      child: SingleChildScrollView(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            // Presets
                            const Text('ROLE PRESET', style: TextStyle(color: Colors.white54, fontSize: 11, fontWeight: FontWeight.bold)),
                            const SizedBox(height: 6),
                            Wrap(
                              spacing: 6,
                              runSpacing: 6,
                              children: AppConstants.rolePresets.map((preset) {
                                final selected = config.preset == preset;
                                return ChoiceChip(
                                  label: Text(preset.replaceAll('_', ' ')),
                                  selected: selected,
                                  selectedColor: AppTheme.primary,
                                  onSelected: (_) {
                                    final next = config.applyPreset(preset, room.activePlayers.length);
                                    _pushConfig(gameProvider, room, next);
                                  },
                                );
                              }).toList(),
                            ),
                            const SizedBox(height: 10),

                            // Bounded Sigma & Glitch Steppers
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                const Text('Sigma', style: TextStyle(color: Colors.white, fontSize: 15)),
                                Row(
                                  children: [
                                    IconButton(
                                      onPressed: config.ucCount > 0 && (config.ucCount - 1 + config.mrWhiteCount >= 1)
                                          ? () => _pushConfig(gameProvider, room, config.copyWith(ucCount: config.ucCount - 1, preset: 'CUSTOM'))
                                          : null,
                                      icon: const Icon(Icons.remove_circle_outline),
                                    ),
                                    Text('${config.ucCount}', style: const TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.bold)),
                                    IconButton(
                                      onPressed: (config.ucCount + config.mrWhiteCount) < maxImposters
                                          ? () => _pushConfig(gameProvider, room, config.copyWith(ucCount: config.ucCount + 1, preset: 'CUSTOM'))
                                          : null,
                                      icon: const Icon(Icons.add_circle_outline),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                const Text('The gLiTcH', style: TextStyle(color: Colors.white, fontSize: 15)),
                                Row(
                                  children: [
                                    IconButton(
                                      onPressed: config.mrWhiteCount > 0 && (config.ucCount + config.mrWhiteCount - 1 >= 1)
                                          ? () => _pushConfig(gameProvider, room, config.copyWith(mrWhiteCount: config.mrWhiteCount - 1, preset: 'CUSTOM'))
                                          : null,
                                      icon: const Icon(Icons.remove_circle_outline),
                                    ),
                                    Text('${config.mrWhiteCount}', style: const TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.bold)),
                                    IconButton(
                                      onPressed: (config.ucCount + config.mrWhiteCount) < maxImposters
                                          ? () => _pushConfig(gameProvider, room, config.copyWith(mrWhiteCount: config.mrWhiteCount + 1, preset: 'CUSTOM'))
                                          : null,
                                      icon: const Icon(Icons.add_circle_outline),
                                    ),
                                  ],
                                ),
                              ],
                            ),

                            // Category selector & custom pack editor
                            const SizedBox(height: 8),
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                const Text('WORD CATEGORY', style: TextStyle(color: Colors.white54, fontSize: 11, fontWeight: FontWeight.bold)),
                                if (room.deckStatus != null)
                                  Text(
                                    'Deck: ${room.deckStatus!['remaining']}/${room.deckStatus!['total']}',
                                    style: const TextStyle(color: AppTheme.primary, fontSize: 11),
                                  ),
                              ],
                            ),
                            const SizedBox(height: 6),
                            Wrap(
                              spacing: 6,
                              runSpacing: 6,
                              children: AppConstants.wordCategories.map((cat) {
                                final selected = config.category == cat;
                                return ChoiceChip(
                                  label: Text(cat),
                                  selected: selected,
                                  selectedColor: AppTheme.primary,
                                  onSelected: (_) {
                                    _pushConfig(gameProvider, room, config.copyWith(category: cat));
                                  },
                                );
                              }).toList(),
                            ),
                            TextButton.icon(
                              onPressed: () => _showCustomWordPackDialog(context, gameProvider, room),
                              icon: const Icon(Icons.edit_note, size: 18),
                              label: Text('Custom Word Pack (${config.customWordCount} pairs)'),
                            ),

                            // Mode Switches
                            SwitchListTile.adaptive(
                              contentPadding: EdgeInsets.zero,
                              title: const Text('Show Roles?', style: TextStyle(color: Colors.white, fontSize: 14)),
                              subtitle: const Text('If off, players only see their word.', style: TextStyle(color: Colors.white38, fontSize: 11)),
                              value: config.showRole,
                              activeTrackColor: AppTheme.primary,
                              onChanged: (val) => _pushConfig(gameProvider, room, config.copyWith(showRole: val)),
                            ),
                            SwitchListTile.adaptive(
                              contentPadding: EdgeInsets.zero,
                              title: const Text('Verbal Clues Mode', style: TextStyle(color: Colors.white, fontSize: 14)),
                              subtitle: const Text('Speak clues aloud in the living room.', style: TextStyle(color: Colors.white38, fontSize: 11)),
                              value: config.verbalMode,
                              activeTrackColor: AppTheme.primary,
                              onChanged: (val) => _pushConfig(gameProvider, room, config.copyWith(verbalMode: val, preset: 'CUSTOM')),
                            ),
                            SwitchListTile.adaptive(
                              contentPadding: EdgeInsets.zero,
                              title: const Text('Pre-Vote Discussion', style: TextStyle(color: Colors.white, fontSize: 14)),
                              subtitle: const Text('Lock voting until everyone is ready or timer ends.', style: TextStyle(color: Colors.white38, fontSize: 11)),
                              value: config.discussionEnabled,
                              activeTrackColor: AppTheme.primary,
                              onChanged: (val) => _pushConfig(
                                gameProvider,
                                room,
                                config.copyWith(
                                  discussionEnabled: val,
                                  discussionTimerSeconds: val ? config.discussionTimerSeconds : 0,
                                  preset: 'CUSTOM',
                                ),
                              ),
                            ),
                            SwitchListTile.adaptive(
                              contentPadding: EdgeInsets.zero,
                              title: const Text('First Speaker Never gLiTcH', style: TextStyle(color: Colors.white, fontSize: 14)),
                              value: config.firstSpeakerNeverGlitch,
                              activeTrackColor: AppTheme.primary,
                              onChanged: (val) => _pushConfig(gameProvider, room, config.copyWith(firstSpeakerNeverGlitch: val, preset: 'CUSTOM')),
                            ),
                            SwitchListTile.adaptive(
                              contentPadding: EdgeInsets.zero,
                              title: const Text('The gLiTcH Last Guess', style: TextStyle(color: Colors.white, fontSize: 14)),
                              value: config.glitchLastGuess,
                              activeTrackColor: AppTheme.primary,
                              onChanged: (val) => _pushConfig(gameProvider, room, config.copyWith(glitchLastGuess: val, preset: 'CUSTOM')),
                            ),

                            // Timers (with explicit Off = 0)
                            _buildTimerChips(
                              'Turn Timer',
                              config.turnTimerSeconds,
                              (sec) => _pushConfig(gameProvider, room, config.copyWith(turnTimerSeconds: sec, preset: 'CUSTOM')),
                            ),
                            _buildTimerChips(
                              'Discussion Timer',
                              config.discussionTimerSeconds,
                              (sec) => _pushConfig(
                                gameProvider,
                                room,
                                config.copyWith(
                                  discussionTimerSeconds: sec,
                                  discussionEnabled: sec > 0 ? true : config.discussionEnabled,
                                  preset: 'CUSTOM',
                                ),
                              ),
                            ),
                            _buildTimerChips(
                              'Voting Timer',
                              config.voteTimerSeconds,
                              (sec) => _pushConfig(gameProvider, room, config.copyWith(voteTimerSeconds: sec, preset: 'CUSTOM')),
                            ),
                            _buildTimerChips(
                              'gLiTcH Guess Timer',
                              config.glitchGuessTimerSeconds,
                              (sec) => _pushConfig(gameProvider, room, config.copyWith(glitchGuessTimerSeconds: sec, preset: 'CUSTOM')),
                            ),
                            const SizedBox(height: 12),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 10),
                    if (!canStart)
                      const Padding(
                        padding: EdgeInsets.only(bottom: 8),
                        child: Text(
                          'Waiting for all players to return to lobby...',
                          style: TextStyle(color: Colors.amber, fontSize: 12, fontWeight: FontWeight.w600),
                        ),
                      ),
                    SizedBox(
                      width: double.infinity,
                      child: ElevatedButton(
                        onPressed: canStart
                            ? () {
                                if (room.activePlayers.length < 3) {
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    const SnackBar(
                                      content: Text('Need at least 3 players to start!'),
                                      backgroundColor: Colors.red,
                                    ),
                                  );
                                  return;
                                }
                                gameProvider.startGameWithConfig(config);
                              }
                            : null,
                        style: ElevatedButton.styleFrom(
                          backgroundColor: AppTheme.primary,
                          padding: const EdgeInsets.symmetric(vertical: 16),
                        ),
                        child: const Text('START MISSION', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16, letterSpacing: 1)),
                      ),
                    ),
                  ],
                ),
              ),
            )
          else
            Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                children: [
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: AppTheme.surface,
                      borderRadius: BorderRadius.circular(14),
                    ),
                    child: Text(
                      'Preset: ${config.preset} • Category: ${config.category}'
                      '${config.category == "CUSTOM" ? " (${config.customWordCount} pairs)" : ""}'
                      ' • Sigma: ${config.ucCount} • gLiTcH: ${config.mrWhiteCount}\n'
                      'Turn: ${config.turnTimerSeconds == 0 ? "Off" : "${config.turnTimerSeconds}s"} • '
                      'Vote: ${config.voteTimerSeconds == 0 ? "Off" : "${config.voteTimerSeconds}s"} • '
                      'Discussion: ${config.discussionEnabled ? (config.discussionTimerSeconds == 0 ? "Untimed" : "${config.discussionTimerSeconds}s") : "Off"}\n'
                      'gLiTcH Guess: ${config.glitchLastGuess ? (config.glitchGuessTimerSeconds == 0 ? "Untimed" : "${config.glitchGuessTimerSeconds}s") : "Off"} • '
                      'Show Roles: ${config.showRole ? "On" : "Off"} • '
                      '1st Speaker Safe: ${config.firstSpeakerNeverGlitch ? "On" : "Off"}'
                      '${config.verbalMode ? " • Verbal Mode" : ""}',
                      textAlign: TextAlign.center,
                      style: const TextStyle(color: Colors.white70, fontSize: 12),
                    ),
                  ),
                  const SizedBox(height: 12),
                  const Text(
                    'Waiting for host to start...',
                    style: TextStyle(color: AppTheme.textMuted, fontStyle: FontStyle.italic),
                  ).animate().fadeIn(),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _LobbyAvatarPickerSheet extends StatefulWidget {
  final GameProvider provider;

  const _LobbyAvatarPickerSheet({required this.provider});

  @override
  State<_LobbyAvatarPickerSheet> createState() => _LobbyAvatarPickerSheetState();
}

class _LobbyAvatarPickerSheetState extends State<_LobbyAvatarPickerSheet> {
  final TextEditingController _customController = TextEditingController();

  @override
  void dispose() {
    _customController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text(
            'PICK YOUR AVATAR',
            textAlign: TextAlign.center,
            style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 16),
          ),
          const SizedBox(height: 16),
          Wrap(
            alignment: WrapAlignment.center,
            spacing: 10,
            runSpacing: 10,
            children: AppConstants.curatedAvatars.asMap().entries.map((entry) {
              final emoji = entry.value;
              return GestureDetector(
                onTap: () {
                  final value = entry.key < AppConstants.canonicalAvatars.length
                      ? entry.key
                      : emoji;
                  widget.provider.updateAvatar(value);
                  Navigator.pop(context);
                },
                child: Container(
                  width: 46,
                  height: 46,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: Colors.black26,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: Colors.white12),
                  ),
                  child: Text(emoji, style: const TextStyle(fontSize: 24)),
                ),
              );
            }).toList(),
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _customController,
                  style: const TextStyle(color: Colors.white),
                  maxLength: 8,
                  decoration: const InputDecoration(
                    hintText: 'Custom emoji...',
                    counterText: '',
                    filled: true,
                    fillColor: Colors.black26,
                    border: OutlineInputBorder(),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              ElevatedButton(
                onPressed: () {
                  final text = _customController.text.trim();
                  if (text.isNotEmpty) {
                    widget.provider.updateAvatar(text);
                    Navigator.pop(context);
                  }
                },
                child: const Text('Apply'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _CustomWordPackDialog extends StatefulWidget {
  final List<List<String>> initialPairs;
  final List<List<String>> savedPairs;
  final Future<void> Function(List<List<String>> pairs) onSave;

  const _CustomWordPackDialog({
    required this.initialPairs,
    this.savedPairs = const [],
    required this.onSave,
  });

  @override
  State<_CustomWordPackDialog> createState() => _CustomWordPackDialogState();
}

class _CustomWordPackDialogState extends State<_CustomWordPackDialog> {
  late final TextEditingController _bulkController;
  final TextEditingController _wordAController = TextEditingController();
  final TextEditingController _wordBController = TextEditingController();

  @override
  void initState() {
    super.initState();
    _bulkController = TextEditingController(
      text: widget.initialPairs.map((p) => '${p[0]}, ${p[1]}').join('\n'),
    );
  }

  @override
  void dispose() {
    _bulkController.dispose();
    _wordAController.dispose();
    _wordBController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      backgroundColor: AppTheme.surface,
      title: const Text('Custom Word Pack', style: TextStyle(color: Colors.white)),
      content: SizedBox(
        width: double.maxFinite,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                'Add a pair or bulk-paste one pair per line (e.g. "Pizza, Pasta").',
                style: TextStyle(color: Colors.white70, fontSize: 12),
              ),
              if (widget.savedPairs.isNotEmpty) ...[
                const SizedBox(height: 8),
                Align(
                  alignment: Alignment.centerLeft,
                  child: OutlinedButton.icon(
                    onPressed: () {
                      _bulkController.text =
                          widget.savedPairs.map((p) => '${p[0]}, ${p[1]}').join('\n');
                    },
                    icon: const Icon(Icons.download, size: 16),
                    label: Text('Load Saved Pack (${widget.savedPairs.length})'),
                  ),
                ),
              ],
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _wordAController,
                      maxLength: 60,
                      style: const TextStyle(color: Colors.white, fontSize: 13),
                      decoration: const InputDecoration(
                        hintText: 'Word A',
                        counterText: '',
                        filled: true,
                        fillColor: Colors.black26,
                        border: OutlineInputBorder(),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: TextField(
                      controller: _wordBController,
                      maxLength: 60,
                      style: const TextStyle(color: Colors.white, fontSize: 13),
                      decoration: const InputDecoration(
                        hintText: 'Word B',
                        counterText: '',
                        filled: true,
                        fillColor: Colors.black26,
                        border: OutlineInputBorder(),
                      ),
                    ),
                  ),
                  IconButton(
                    icon: const Icon(Icons.add_circle, color: AppTheme.primary),
                    onPressed: () {
                      final a = _wordAController.text.trim();
                      final b = _wordBController.text.trim();
                      if (a.isNotEmpty && b.isNotEmpty && a.toLowerCase() != b.toLowerCase()) {
                        final line = '$a, $b';
                        _bulkController.text = _bulkController.text.trim().isEmpty
                            ? line
                            : '${_bulkController.text.trim()}\n$line';
                        _wordAController.clear();
                        _wordBController.clear();
                      }
                    },
                  ),
                ],
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _bulkController,
                maxLines: 6,
                style: const TextStyle(color: Colors.white, fontSize: 13),
                decoration: const InputDecoration(
                  hintText: 'Coffee, Tea\nBatman, Superman',
                  filled: true,
                  fillColor: Colors.black26,
                  border: OutlineInputBorder(),
                ),
              ),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        ElevatedButton(
          onPressed: () async {
            final pairs = WordPacks.parseBulkCustomWords(_bulkController.text);
            await widget.onSave(pairs);
            if (context.mounted) Navigator.pop(context);
          },
          child: const Text('Save Pack'),
        ),
      ],
    );
  }
}
