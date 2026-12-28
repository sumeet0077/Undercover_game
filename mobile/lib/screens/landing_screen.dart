import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:provider/provider.dart';
import '../core/constants.dart';
import '../core/theme.dart';
import '../providers/game_provider.dart';
import '../providers/pass_and_play_provider.dart';
import '../utils/invite_parser.dart';
import 'lobby_screen.dart';
import 'pass_and_play_screen.dart';

class LandingScreen extends StatefulWidget {
  const LandingScreen({super.key});

  @override
  State<LandingScreen> createState() => _LandingScreenState();
}

class _LandingScreenState extends State<LandingScreen> {
  final TextEditingController _nameController = TextEditingController();
  final TextEditingController _roomController = TextEditingController();
  bool _isJoining = false;
  bool _isNavigating = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final provider = context.read<GameProvider>();
      if (provider.playerName.isNotEmpty) {
        _nameController.text = provider.playerName;
      }
      final pending = provider.consumePendingInviteRoomId();
      if (pending != null && pending.isNotEmpty) {
        setState(() {
          _isJoining = true;
          _roomController.text = pending;
        });
      }
    });
  }

  @override
  void dispose() {
    _nameController.dispose();
    _roomController.dispose();
    super.dispose();
  }

  Future<void> _createRoom() async {
    final gameProvider = context.read<GameProvider>();
    if (_nameController.text.trim().isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Please enter your name')),
      );
      return;
    }
    await gameProvider.setPlayerName(_nameController.text.trim());
    gameProvider.createRoom();
  }

  Future<void> _joinRoom() async {
    final gameProvider = context.read<GameProvider>();
    if (_nameController.text.trim().isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Please enter your name')),
      );
      return;
    }
    final details = parseRoomInviteDetails(_roomController.text);
    final parsed = details.roomId;
    if (parsed == null || parsed.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Please enter a valid Room Code or invite link')),
      );
      return;
    }
    _roomController.text = parsed;
    if (details.serverUrl != null && details.serverUrl != gameProvider.serverUrl) {
      gameProvider.setPendingInvite(parsed, serverUrl: details.serverUrl);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Confirm server switch above before joining')),
      );
      return;
    }
    await gameProvider.setPlayerName(_nameController.text.trim());
    gameProvider.joinRoom(parsed);
  }

  void _showAvatarPicker(BuildContext context, GameProvider provider) {
    showModalBottomSheet(
      context: context,
      backgroundColor: AppTheme.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (_) => _LandingAvatarPickerSheet(provider: provider),
    );
  }

  void _showServerSettingsDialog(BuildContext context, GameProvider provider) {
    showDialog(
      context: context,
      builder: (_) => _ServerSettingsDialog(provider: provider),
    );
  }

  @override
  Widget build(BuildContext context) {
    final gameProvider = context.watch<GameProvider>();

    if (gameProvider.pendingInviteRoomId != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        final pending = gameProvider.consumePendingInviteRoomId();
        if (pending != null && pending.isNotEmpty) {
          setState(() {
            _isJoining = true;
            _roomController.text = pending;
          });
        }
      });
    }

    if (!_isNavigating && gameProvider.room != null) {
      _isNavigating = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        Navigator.pushReplacement(
          context,
          MaterialPageRoute(builder: (_) => const LobbyScreen()),
        );
      });
    }

    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        leadingWidth: 130,
        leading: Padding(
          padding: const EdgeInsets.only(left: 12),
          child: Center(
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
              decoration: BoxDecoration(
                color: AppTheme.surface,
                borderRadius: BorderRadius.circular(20),
                border: Border.all(
                  color: gameProvider.isConnected ? Colors.green.withValues(alpha: 0.4) : Colors.red.withValues(alpha: 0.4),
                ),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 8,
                    height: 8,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: gameProvider.isConnected ? Colors.green : Colors.red,
                    ),
                  ),
                  const SizedBox(width: 6),
                  Text(
                    gameProvider.isConnected ? '${gameProvider.latency}ms' : 'Offline',
                    style: const TextStyle(color: Colors.white70, fontSize: 11, fontWeight: FontWeight.bold),
                  ),
                ],
              ),
            ),
          ),
        ),
        actions: [
          IconButton(
            tooltip: gameProvider.sfxMuted ? 'Unmute SFX' : 'Mute SFX',
            icon: Icon(
              gameProvider.sfxMuted ? Icons.volume_off : Icons.volume_up,
              color: gameProvider.sfxMuted ? Colors.redAccent : Colors.white70,
            ),
            onPressed: () => gameProvider.toggleSfxMute(),
          ),
          IconButton(
            tooltip: gameProvider.ttsMuted ? 'Unmute TTS' : 'Mute TTS',
            icon: Icon(
              gameProvider.ttsMuted ? Icons.voice_over_off : Icons.record_voice_over,
              color: gameProvider.ttsMuted ? Colors.redAccent : Colors.white70,
            ),
            onPressed: () => gameProvider.toggleTtsMute(),
          ),
          IconButton(
            tooltip: 'Server Settings',
            icon: const Icon(Icons.settings, color: Colors.white70),
            onPressed: () => _showServerSettingsDialog(context, gameProvider),
          ),
        ],
      ),
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Text(
                'SIGMA\nBLUFF',
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.displayLarge?.copyWith(
                      color: AppTheme.primary,
                      fontWeight: FontWeight.w900,
                      letterSpacing: -2,
                      height: 0.9,
                    ),
              ).animate().fadeIn().scale(),

              TextButton.icon(
                onPressed: () async {
                  final result = await context.read<GameProvider>().checkServerHealth();
                  if (context.mounted) {
                    showDialog(
                      context: context,
                      builder: (c) => AlertDialog(
                        backgroundColor: AppTheme.surface,
                        title: const Text('Connection Test', style: TextStyle(color: Colors.white)),
                        content: Text('$result\nEndpoint: ${gameProvider.serverUrl}', style: const TextStyle(color: Colors.white70)),
                        actions: [
                          TextButton(onPressed: () => Navigator.pop(c), child: const Text('OK')),
                        ],
                      ),
                    );
                  }
                },
                icon: const Icon(Icons.bolt, color: Colors.white54, size: 16),
                label: const Text('Test Connectivity', style: TextStyle(color: Colors.white54, fontSize: 12)),
              ),

              const SizedBox(height: 16),

              // Avatar + Name row
              InkWell(
                onTap: () => _showAvatarPicker(context, gameProvider),
                borderRadius: BorderRadius.circular(14),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                  decoration: BoxDecoration(
                    color: AppTheme.surface,
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: Colors.white12),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(gameProvider.myAvatarDisplay, style: const TextStyle(fontSize: 28)),
                      const SizedBox(width: 10),
                      const Text('Tap to change avatar', style: TextStyle(color: Colors.white70, fontSize: 13)),
                    ],
                  ),
                ),
              ),

              const SizedBox(height: 16),

              if (gameProvider.pendingInviteServerUrl != null) ...[
                Container(
                  width: double.infinity,
                  margin: const EdgeInsets.only(bottom: 16),
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: Colors.amber.withValues(alpha: 0.14),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: Colors.amber.withValues(alpha: 0.5)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const Text(
                        'INVITE SERVER SWITCH',
                        style: TextStyle(
                          color: Colors.amber,
                          fontSize: 11,
                          fontWeight: FontWeight.bold,
                          letterSpacing: 1.2,
                        ),
                      ),
                      const SizedBox(height: 6),
                      Text(
                        'This invite points to a different server:\n${gameProvider.pendingInviteServerUrl}',
                        style: const TextStyle(color: Colors.white, fontSize: 12),
                      ),
                      const SizedBox(height: 10),
                      Row(
                        children: [
                          Expanded(
                            child: OutlinedButton(
                              onPressed: gameProvider.dismissPendingInviteServer,
                              child: const Text('Keep Current'),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: ElevatedButton(
                              onPressed: () => gameProvider.confirmPendingInviteServer(),
                              child: const Text('Switch & Connect'),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ],

              TextField(
                controller: _nameController,
                maxLength: 24,
                style: const TextStyle(color: Colors.white),
                decoration: InputDecoration(
                  labelText: 'Your Agent Name',
                  counterText: '',
                  filled: true,
                  fillColor: AppTheme.surface,
                  border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                  prefixIcon: const Icon(Icons.person, color: Colors.white70),
                  labelStyle: const TextStyle(color: Colors.white70),
                ),
              ).animate().fadeIn(delay: 200.ms).slideY(begin: 0.2),

              const SizedBox(height: 20),

              if (_isJoining) ...[
                TextField(
                  controller: _roomController,
                  style: const TextStyle(color: Colors.white),
                  textCapitalization: TextCapitalization.characters,
                  decoration: InputDecoration(
                    labelText: 'Room Code or Invite Link',
                    filled: true,
                    fillColor: AppTheme.surface,
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                    prefixIcon: const Icon(Icons.key, color: Colors.white70),
                    labelStyle: const TextStyle(color: Colors.white70),
                  ),
                ).animate().fadeIn().slideY(begin: 0.2),
                const SizedBox(height: 20),
              ],

              if (gameProvider.isLoading)
                const CircularProgressIndicator()
              else ...[
                if (_isJoining)
                  Row(
                    children: [
                      Expanded(
                        child: OutlinedButton(
                          onPressed: () => setState(() => _isJoining = false),
                          style: OutlinedButton.styleFrom(
                            side: const BorderSide(color: Colors.white),
                            padding: const EdgeInsets.symmetric(vertical: 16),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                          ),
                          child: const Text('Back', style: TextStyle(color: Colors.white)),
                        ),
                      ),
                      const SizedBox(width: 16),
                      Expanded(
                        child: ElevatedButton(
                          onPressed: _joinRoom,
                          child: const Text('Join Mission'),
                        ),
                      ),
                    ],
                  )
                else
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      ElevatedButton(
                        onPressed: _createRoom,
                        child: const Text('CREATE MISSION'),
                      ),
                      const SizedBox(height: 14),
                      OutlinedButton(
                        onPressed: () => setState(() => _isJoining = true),
                        style: OutlinedButton.styleFrom(
                          side: const BorderSide(color: AppTheme.primary),
                          padding: const EdgeInsets.symmetric(vertical: 16),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                        ),
                        child: const Text('JOIN MISSION', style: TextStyle(color: AppTheme.primary)),
                      ),
                      const SizedBox(height: 14),
                      OutlinedButton.icon(
                        onPressed: () {
                          PassAndPlayProvider? existing;
                          try {
                            existing = context.read<PassAndPlayProvider>();
                          } catch (_) {
                            existing = null;
                          }
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) => existing != null
                                  ? const PassAndPlayScreen()
                                  : ChangeNotifierProvider(
                                      create: (_) => PassAndPlayProvider(),
                                      child: const PassAndPlayScreen(),
                                    ),
                            ),
                          );
                        },
                        icon: const Icon(Icons.phonelink_ring, color: AppTheme.secondary),
                        label: const Text(
                          'PASS & PLAY (1 DEVICE)',
                          style: TextStyle(color: AppTheme.secondary, fontWeight: FontWeight.bold),
                        ),
                        style: OutlinedButton.styleFrom(
                          side: const BorderSide(color: AppTheme.secondary),
                          padding: const EdgeInsets.symmetric(vertical: 16),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                        ),
                      ),
                    ],
                  ),
              ].animate(interval: 100.ms).fadeIn(delay: 300.ms),

              if (gameProvider.errorMessage != null)
                Padding(
                  padding: const EdgeInsets.only(top: 20),
                  child: Text(
                    gameProvider.errorMessage!,
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: AppTheme.undercover, fontWeight: FontWeight.w600),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _LandingAvatarPickerSheet extends StatefulWidget {
  final GameProvider provider;

  const _LandingAvatarPickerSheet({required this.provider});

  @override
  State<_LandingAvatarPickerSheet> createState() => _LandingAvatarPickerSheetState();
}

class _LandingAvatarPickerSheetState extends State<_LandingAvatarPickerSheet> {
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
            'CHOOSE AGENT AVATAR',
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
              final isSelected = widget.provider.myAvatarDisplay == emoji;
              return GestureDetector(
                onTap: () {
                  final value = entry.key < AppConstants.canonicalAvatars.length
                      ? entry.key
                      : emoji;
                  widget.provider.setMyAvatar(value);
                  Navigator.pop(context);
                },
                child: Container(
                  width: 48,
                  height: 48,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: isSelected
                        ? AppTheme.primary.withValues(alpha: 0.3)
                        : Colors.black26,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: isSelected ? AppTheme.primary : Colors.white12,
                    ),
                  ),
                  child: Text(emoji, style: const TextStyle(fontSize: 24)),
                ),
              );
            }).toList(),
          ),
          const SizedBox(height: 16),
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
                    widget.provider.setMyAvatar(text);
                    Navigator.pop(context);
                  }
                },
                child: const Text('Use'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _ServerSettingsDialog extends StatefulWidget {
  final GameProvider provider;

  const _ServerSettingsDialog({required this.provider});

  @override
  State<_ServerSettingsDialog> createState() => _ServerSettingsDialogState();
}

class _ServerSettingsDialogState extends State<_ServerSettingsDialog> {
  late final TextEditingController _urlController;

  @override
  void initState() {
    super.initState();
    _urlController = TextEditingController(text: widget.provider.serverUrl);
  }

  @override
  void dispose() {
    _urlController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      backgroundColor: AppTheme.surface,
      title: const Text('Server Endpoint', style: TextStyle(color: Colors.white)),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text(
              'Presets:',
              style: TextStyle(color: Colors.white70, fontSize: 12),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                ActionChip(
                  label: const Text('Production'),
                  onPressed: () => _urlController.text = AppConstants.productionUrl,
                ),
                ActionChip(
                  label: const Text('Localhost iOS'),
                  onPressed: () => _urlController.text = AppConstants.iosLocalhostUrl,
                ),
                ActionChip(
                  label: const Text('Android Emulator'),
                  onPressed: () => _urlController.text = AppConstants.androidEmulatorUrl,
                ),
              ],
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _urlController,
              style: const TextStyle(color: Colors.white, fontSize: 13),
              decoration: const InputDecoration(
                labelText: 'Server URL',
                labelStyle: TextStyle(color: Colors.white70),
                filled: true,
                fillColor: Colors.black26,
                border: OutlineInputBorder(),
              ),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        ElevatedButton(
          onPressed: () async {
            final next = _urlController.text.trim();
            if (next.isNotEmpty) {
              await widget.provider.setServerUrl(next);
            }
            if (context.mounted) Navigator.pop(context);
          },
          child: const Text('Save & Reconnect'),
        ),
      ],
    );
  }
}
