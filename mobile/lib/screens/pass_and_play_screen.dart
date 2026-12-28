import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/constants.dart';
import '../core/theme.dart';
import '../data/word_packs.dart';
import '../models/room_config.dart';
import '../providers/pass_and_play_provider.dart';
import '../services/audio_service.dart';
import '../services/tts_service.dart';
import '../widgets/secret_word_card.dart';

class PassAndPlayScreen extends StatefulWidget {
  const PassAndPlayScreen({super.key});

  @override
  State<PassAndPlayScreen> createState() => _PassAndPlayScreenState();
}

class _PassAndPlayScreenState extends State<PassAndPlayScreen> {
  final TextEditingController _clueController = TextEditingController();
  final TextEditingController _glitchGuessController = TextEditingController();

  @override
  void dispose() {
    _clueController.dispose();
    _glitchGuessController.dispose();
    super.dispose();
  }

  String _roleLabel(String role) {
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

  Widget _buildGlitchGuessBanner(Map<String, dynamic> g) {
    final correct = g['correct'] == true;
    final skipped = g['skipped'] == true;
    final timedOut = g['timedOut'] == true;
    final name = g['playerName']?.toString() ?? 'The gLiTcH';
    final guess = (g['guess']?.toString() ?? '').trim();

    final String msg;
    if (correct) {
      msg = '⚡ $name guessed "$guess" — CORRECT!';
    } else if (skipped) {
      msg = '⚡ $name skipped the Pack word guess.';
    } else if (timedOut) {
      msg = '⚡ $name ran out of time to guess the Pack word.';
    } else if (guess.isNotEmpty) {
      msg = '⚡ $name guessed "$guess" — MISSED!';
    } else {
      msg = '⚡ $name missed the Pack word.';
    }

    final color = correct ? Colors.green : AppTheme.mrWhite;
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.16),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: color.withValues(alpha: 0.5)),
      ),
      child: Text(
        msg,
        textAlign: TextAlign.center,
        style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w600),
      ),
    );
  }

  Widget _buildClueHistoryList(PassAndPlayProvider pnp) {
    if (pnp.previousRounds.isEmpty && pnp.descriptions.isEmpty) {
      return const Center(
        child: Text(
          'No clues submitted yet.',
          style: TextStyle(color: Colors.white38, fontStyle: FontStyle.italic),
        ),
      );
    }
    return ListView(
      children: [
        ...pnp.previousRounds.asMap().entries.map((entry) {
          final roundIdx = entry.key;
          final roundDescs = entry.value;
          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Text(
                  'ROUND ${roundIdx + 1}',
                  style: const TextStyle(
                    color: Colors.white38,
                    fontSize: 11,
                    fontWeight: FontWeight.bold,
                    letterSpacing: 1.1,
                  ),
                ),
              ),
              ...roundDescs.map((d) => Card(
                    color: AppTheme.surface.withValues(alpha: 0.6),
                    child: ListTile(
                      dense: true,
                      title: Text('${d['name']}',
                          style: const TextStyle(color: Colors.white70, fontWeight: FontWeight.bold)),
                      subtitle: Text('${d['text']}', style: const TextStyle(color: Colors.white70)),
                    ),
                  )),
            ],
          );
        }),
        if (pnp.previousRounds.isNotEmpty && pnp.descriptions.isNotEmpty)
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 6),
            child: Text(
              'CURRENT ROUND',
              style: TextStyle(
                color: AppTheme.primary,
                fontSize: 11,
                fontWeight: FontWeight.bold,
                letterSpacing: 1.1,
              ),
            ),
          ),
        ...pnp.descriptions.map((d) => Card(
              color: AppTheme.surface,
              child: ListTile(
                title: Text('${d['name']}',
                    style: const TextStyle(color: AppTheme.primary, fontWeight: FontWeight.bold)),
                subtitle: Text('${d['text']}', style: const TextStyle(color: Colors.white)),
              ),
            )),
      ],
    );
  }

  void _showAvatarModal(BuildContext context, PassAndPlayProvider pnp, int playerIndex) {
    showModalBottomSheet(
      context: context,
      backgroundColor: AppTheme.surface,
      builder: (sheetCtx) => Padding(
        padding: const EdgeInsets.all(20),
        child: Wrap(
          alignment: WrapAlignment.center,
          spacing: 10,
          runSpacing: 10,
          children: AppConstants.curatedAvatars.map((emoji) {
            return GestureDetector(
              onTap: () {
                pnp.updatePlayerAvatar(playerIndex, emoji);
                Navigator.pop(sheetCtx);
              },
              child: Container(
                width: 46,
                height: 46,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: Colors.black26,
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Text(emoji, style: const TextStyle(fontSize: 24)),
              ),
            );
          }).toList(),
        ),
      ),
    );
  }

  void _showCustomPackDialog(BuildContext context, PassAndPlayProvider pnp) {
    showDialog(
      context: context,
      builder: (_) => _PassAndPlayCustomPackDialog(
        initialPairs: pnp.config.customWords,
        onSave: (pairs) {
          pnp.updateConfig(
            pnp.config.copyWith(
              category: pairs.isNotEmpty ? 'CUSTOM' : pnp.config.category,
              customWords: pairs,
              customWordCount: pairs.length,
            ),
          );
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final pnp = context.watch<PassAndPlayProvider>();
    final cfg = pnp.config;

    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: AppBar(
        title: Text(
          pnp.phase == PassAndPlayPhase.setup
              ? 'PASS & PLAY SETUP'
              : 'MATCH ${pnp.matchCount} • ROUND ${pnp.round}',
          style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15),
        ),
        backgroundColor: AppTheme.background,
        elevation: 0,
        actions: [
          IconButton(
            tooltip: AudioService.instance.isMuted ? 'Unmute SFX' : 'Mute SFX',
            icon: Icon(
              AudioService.instance.isMuted ? Icons.volume_off : Icons.volume_up,
              color: AudioService.instance.isMuted ? Colors.redAccent : Colors.white70,
              size: 20,
            ),
            onPressed: () async {
              await AudioService.instance.toggleMute();
              if (mounted) setState(() {});
            },
          ),
          IconButton(
            tooltip: TtsService.instance.isMuted ? 'Unmute TTS' : 'Mute TTS',
            icon: Icon(
              TtsService.instance.isMuted ? Icons.voice_over_off : Icons.record_voice_over,
              color: TtsService.instance.isMuted ? Colors.redAccent : Colors.white70,
              size: 20,
            ),
            onPressed: () async {
              await TtsService.instance.toggleMute();
              if (mounted) setState(() {});
            },
          ),
          if (pnp.remainingSeconds != null)
            Center(
              child: Padding(
                padding: const EdgeInsets.only(right: 12),
                child: Text(
                  '⏱️ ${pnp.remainingSeconds}s',
                  style: TextStyle(
                    color: pnp.remainingSeconds! <= 10 ? Colors.redAccent : AppTheme.primary,
                    fontWeight: FontWeight.bold,
                  ),
                ),
              ),
            ),
          if (pnp.phase != PassAndPlayPhase.setup)
            IconButton(
              tooltip: 'Back to Setup',
              icon: const Icon(Icons.settings_backup_restore),
              onPressed: pnp.returnToSetup,
            ),
        ],
      ),
      body: SafeArea(
        child: _buildPhaseBody(context, pnp, cfg),
      ),
    );
  }

  Widget _buildPhaseBody(BuildContext context, PassAndPlayProvider pnp, RoomConfig cfg) {
    switch (pnp.phase) {
      case PassAndPlayPhase.setup:
        return _buildSetup(context, pnp, cfg);
      case PassAndPlayPhase.cardHandoff:
        final p = pnp.currentHandoffPlayer!;
        return Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(p.avatar, style: const TextStyle(fontSize: 64)),
                const SizedBox(height: 16),
                Text(
                  'Pass device to ${p.name}',
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: Colors.white, fontSize: 24, fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 8),
                const Text(
                  'Make sure nobody else is peeking at the screen.',
                  style: TextStyle(color: Colors.white54),
                ),
                const SizedBox(height: 28),
                ElevatedButton(
                  onPressed: pnp.revealCurrentCard,
                  child: const Text('REVEAL MY SECRET CARD'),
                ),
              ],
            ),
          ),
        );
      case PassAndPlayPhase.cardReveal:
        final p = pnp.currentHandoffPlayer!;
        return Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text('${p.avatar} ${p.name}',
                    style: const TextStyle(color: Colors.white, fontSize: 20, fontWeight: FontWeight.bold)),
                const SizedBox(height: 12),
                SecretWordCard(
                  word: p.word,
                  role: p.role,
                  showRole: cfg.showRole,
                ),
                const SizedBox(height: 20),
                ElevatedButton(
                  onPressed: pnp.hideAndNextCard,
                  child: const Text('HIDE & PASS'),
                ),
              ],
            ),
          ),
        );
      case PassAndPlayPhase.clueRound:
        final speaker = pnp.currentSpeaker;
        return Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            children: [
              if (pnp.glitchGuessResult != null)
                _buildGlitchGuessBanner(pnp.glitchGuessResult!),
              Text(
                'SPEAKER: ${speaker?.avatar ?? ""} ${speaker?.name ?? ""}',
                style: const TextStyle(color: AppTheme.primary, fontSize: 18, fontWeight: FontWeight.bold),
              ),
              const SizedBox(height: 12),
              Expanded(child: _buildClueHistoryList(pnp)),
              if (cfg.verbalMode)
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton.icon(
                    onPressed: pnp.markSpokenClue,
                    icon: const Icon(Icons.mic),
                    label: Text('${speaker?.name ?? "Speaker"} Done Speaking'),
                  ),
                )
              else
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _clueController,
                        maxLength: 200,
                        style: const TextStyle(color: Colors.white),
                        onSubmitted: (val) {
                          final text = val.trim();
                          if (text.isNotEmpty) {
                            _clueController.clear();
                            pnp.submitClue(text);
                          }
                        },
                        decoration: const InputDecoration(
                          hintText: 'Enter clue...',
                          counterText: '',
                          filled: true,
                          fillColor: AppTheme.surface,
                          border: OutlineInputBorder(),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    ElevatedButton(
                      onPressed: () {
                        final text = _clueController.text.trim();
                        if (text.isNotEmpty) {
                          _clueController.clear();
                          pnp.submitClue(text);
                        }
                      },
                      child: const Text('Submit'),
                    ),
                  ],
                ),
            ],
          ),
        );
      case PassAndPlayPhase.discussion:
        return Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            children: [
              Text(
                'DISCUSSION (${pnp.readyToVote.length}/${pnp.alivePlayers.length} Ready)',
                style: const TextStyle(color: AppTheme.primary, fontSize: 18, fontWeight: FontWeight.bold),
              ),
              const SizedBox(height: 10),
              Expanded(
                flex: 1,
                child: _buildClueHistoryList(pnp),
              ),
              const Divider(color: Colors.white12),
              Expanded(
                flex: 1,
                child: ListView(
                  children: pnp.alivePlayers.map((p) {
                    final ready = pnp.readyToVote.contains(p.id);
                    return CheckboxListTile(
                      value: ready,
                      title: Text('${p.avatar} ${p.name}', style: const TextStyle(color: Colors.white)),
                      onChanged: (_) => pnp.toggleReady(p.id),
                    );
                  }).toList(),
                ),
              ),
              SizedBox(
                width: double.infinity,
                child: ElevatedButton(
                  onPressed: pnp.startVotingNow,
                  child: const Text('START VOTE NOW'),
                ),
              ),
            ],
          ),
        );
      case PassAndPlayPhase.voteHandoff:
        final voter = pnp.currentVoter!;
        return Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(voter.avatar, style: const TextStyle(fontSize: 64)),
                const SizedBox(height: 16),
                Text(
                  'Pass to ${voter.name} to Vote',
                  style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 24),
                ElevatedButton(
                  onPressed: pnp.openVoterBallot,
                  child: const Text('OPEN SECRET BALLOT'),
                ),
              ],
            ),
          ),
        );
      case PassAndPlayPhase.voteSelect:
        final voter = pnp.currentVoter!;
        final targets = pnp.alivePlayers.where((p) => p.id != voter.id).toList();
        return Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            children: [
              Text(
                '${voter.name}, cast your secret vote:',
                style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold),
              ),
              const SizedBox(height: 12),
              Expanded(
                child: ListView(
                  children: targets
                      .map((t) => Card(
                            color: AppTheme.surface,
                            child: ListTile(
                              leading: Text(t.avatar, style: const TextStyle(fontSize: 28)),
                              title: Text(t.name, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
                              trailing: ElevatedButton(
                                onPressed: () => pnp.castVote(t.id),
                                child: const Text('Vote'),
                              ),
                            ),
                          ))
                      .toList(),
                ),
              ),
              SizedBox(
                width: double.infinity,
                child: OutlinedButton(
                  onPressed: () => pnp.castVote('SKIP'),
                  child: const Text('SKIP VOTE'),
                ),
              ),
            ],
          ),
        );
      case PassAndPlayPhase.voteResult:
        final res = pnp.lastVoteResult ?? {};
        final elim = res['eliminated'];
        final ballots = (res['ballots'] as List?) ?? [];
        return Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Text(
                res['result'] == 'Tie'
                    ? 'TIE - NO ELIMINATION'
                    : res['result'] == 'Skipped'
                        ? 'VOTE SKIPPED'
                        : '${elim?['name']} ELIMINATED',
                style: const TextStyle(color: Colors.white, fontSize: 24, fontWeight: FontWeight.bold),
              ),
              if (elim != null)
                Text(
                  'Role: ${_roleLabel(elim['role']?.toString() ?? '')}',
                  style: const TextStyle(color: AppTheme.primary, fontSize: 16),
                ),
              const SizedBox(height: 16),
              const Text('BALLOTS', style: TextStyle(color: Colors.white54, fontWeight: FontWeight.bold)),
              const SizedBox(height: 8),
              Expanded(
                child: ListView(
                  children: ballots
                      .map((b) => ListTile(
                            dense: true,
                            title: Text(
                              '${b['voterName']} ➔ ${b['targetName']}',
                              textAlign: TextAlign.center,
                              style: const TextStyle(color: Colors.white70),
                            ),
                          ))
                      .toList(),
                ),
              ),
              SizedBox(
                width: double.infinity,
                child: ElevatedButton(
                  onPressed: pnp.proceedFromVoteResult,
                  child: const Text('CONTINUE'),
                ),
              ),
            ],
          ),
        );
      case PassAndPlayPhase.glitchGuess:
        final glitch = pnp.guessingGlitchPlayer;
        return Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  '${glitch?.name ?? "The gLiTcH"} — FINAL GUESS!',
                  style: const TextStyle(color: AppTheme.mrWhite, fontSize: 22, fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _glitchGuessController,
                  style: const TextStyle(color: Colors.white),
                  onSubmitted: (val) {
                    final g = val.trim();
                    if (g.isNotEmpty) {
                      _glitchGuessController.clear();
                      pnp.submitGlitchGuess(g);
                    }
                  },
                  decoration: const InputDecoration(
                    labelText: 'Guess The Pack Word',
                    filled: true,
                    fillColor: AppTheme.surface,
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 16),
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton(
                    onPressed: () {
                      final g = _glitchGuessController.text.trim();
                      if (g.isNotEmpty) {
                        _glitchGuessController.clear();
                        pnp.submitGlitchGuess(g);
                      }
                    },
                    child: const Text('SUBMIT GUESS'),
                  ),
                ),
                if (cfg.glitchGuessTimerSeconds == 0) ...[
                  const SizedBox(height: 8),
                  TextButton(
                    onPressed: pnp.skipGlitchGuess,
                    child: const Text('Skip Guess', style: TextStyle(color: Colors.orange)),
                  ),
                ],
              ],
            ),
          ),
        );
      case PassAndPlayPhase.gameOver:
        final winTitle = pnp.winners == 'PACK'
            ? 'THE PACK WINS!'
            : (pnp.winners == 'SIGMA' ? 'THE SIGMA WINS!' : 'THE gLiTcH WINS!');
        return Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            children: [
              Text(winTitle,
                  style: const TextStyle(color: Colors.amber, fontSize: 26, fontWeight: FontWeight.bold)),
              if (pnp.wordPair.length >= 2)
                Text('Words: ${pnp.wordPair[0]} / ${pnp.wordPair[1]}',
                    style: const TextStyle(color: AppTheme.primary)),
              if (pnp.glitchGuessResult != null) ...[
                const SizedBox(height: 8),
                _buildGlitchGuessBanner(pnp.glitchGuessResult!),
              ],
              const SizedBox(height: 12),
              Expanded(
                child: ListView(
                  children: [
                    ...pnp.players.map((p) => Card(
                          color: AppTheme.surface,
                          child: ListTile(
                            leading: Text(p.avatar, style: const TextStyle(fontSize: 24)),
                            title: Text(p.name, style: const TextStyle(color: Colors.white)),
                            subtitle: Text(p.word, style: const TextStyle(color: Colors.white54)),
                            trailing: Text(
                              _roleLabel(p.role),
                              style: TextStyle(
                                fontWeight: FontWeight.bold,
                                color: p.role == 'PACK' ? Colors.greenAccent : Colors.redAccent,
                              ),
                            ),
                          ),
                        )),
                    const SizedBox(height: 12),
                    const Text('SCOREBOARD', style: TextStyle(color: AppTheme.primary, fontWeight: FontWeight.bold)),
                    ...pnp.scoreboard.map((s) => ListTile(
                          dense: true,
                          title: Text('${s['avatar']} ${s['name']}', style: const TextStyle(color: Colors.white)),
                          trailing: Text('${s['points']} pts (${s['wins']}W)',
                              style: const TextStyle(color: Colors.amber, fontWeight: FontWeight.bold)),
                        )),
                  ],
                ),
              ),
              SizedBox(
                width: double.infinity,
                child: ElevatedButton(
                  onPressed: pnp.nextMatch,
                  child: const Text('NEXT MATCH (SAME PLAYERS)'),
                ),
              ),
              const SizedBox(height: 8),
              SizedBox(
                width: double.infinity,
                child: OutlinedButton(
                  onPressed: pnp.returnToSetup,
                  child: const Text('BACK TO SETUP'),
                ),
              ),
            ],
          ),
        );
    }
  }

  Widget _buildSetup(BuildContext context, PassAndPlayProvider pnp, RoomConfig cfg) {
    final maxImposters = RoomConfig.maxImpostersFor(pnp.players.length);
    return Column(
      children: [
        Expanded(
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text('PLAYERS (${pnp.players.length}/12)',
                      style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
                  TextButton.icon(
                    onPressed: pnp.players.length < 12 ? pnp.addPlayer : null,
                    icon: const Icon(Icons.person_add),
                    label: const Text('Add Player'),
                  ),
                ],
              ),
              ...pnp.players.asMap().entries.map((entry) {
                final i = entry.key;
                final p = entry.value;
                return Card(
                  color: AppTheme.surface,
                  child: ListTile(
                    leading: GestureDetector(
                      onTap: () => _showAvatarModal(context, pnp, i),
                      child: Text(p.avatar, style: const TextStyle(fontSize: 28)),
                    ),
                    title: TextFormField(
                      key: ValueKey('pnp_name_${p.id}'),
                      initialValue: p.name,
                      maxLength: 24,
                      style: const TextStyle(color: Colors.white),
                      decoration: const InputDecoration(
                        border: InputBorder.none,
                        counterText: '',
                      ),
                      onChanged: (v) => pnp.updatePlayerName(i, v),
                    ),
                    trailing: pnp.players.length > 3
                        ? IconButton(
                            icon: const Icon(Icons.delete_outline, color: Colors.redAccent),
                            onPressed: () => pnp.removePlayer(i),
                          )
                        : null,
                  ),
                );
              }),
              const SizedBox(height: 12),
              const Text('PRESET', style: TextStyle(color: Colors.white54, fontSize: 12, fontWeight: FontWeight.bold)),
              Wrap(
                spacing: 6,
                children: AppConstants.rolePresets.map((preset) {
                  return ChoiceChip(
                    label: Text(preset.replaceAll('_', ' ')),
                    selected: cfg.preset == preset,
                    onSelected: (_) => pnp.applyPreset(preset),
                  );
                }).toList(),
              ),
              const SizedBox(height: 8),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text('Sigma', style: TextStyle(color: Colors.white, fontSize: 15)),
                  Row(
                    children: [
                      IconButton(
                        tooltip: 'Decrease Sigma',
                        onPressed: cfg.ucCount > 0 && (cfg.ucCount - 1 + cfg.mrWhiteCount >= 1)
                            ? () => pnp.updateConfig(cfg.copyWith(ucCount: cfg.ucCount - 1, preset: 'CUSTOM'))
                            : null,
                        icon: const Icon(Icons.remove_circle_outline),
                      ),
                      Text('${cfg.ucCount}', style: const TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.bold)),
                      IconButton(
                        tooltip: 'Increase Sigma',
                        onPressed: (cfg.ucCount + cfg.mrWhiteCount) < maxImposters
                            ? () => pnp.updateConfig(cfg.copyWith(ucCount: cfg.ucCount + 1, preset: 'CUSTOM'))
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
                        tooltip: 'Decrease The gLiTcH',
                        onPressed: cfg.mrWhiteCount > 0 && (cfg.ucCount + cfg.mrWhiteCount - 1 >= 1)
                            ? () => pnp.updateConfig(cfg.copyWith(mrWhiteCount: cfg.mrWhiteCount - 1, preset: 'CUSTOM'))
                            : null,
                        icon: const Icon(Icons.remove_circle_outline),
                      ),
                      Text('${cfg.mrWhiteCount}', style: const TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.bold)),
                      IconButton(
                        tooltip: 'Increase The gLiTcH',
                        onPressed: (cfg.ucCount + cfg.mrWhiteCount) < maxImposters
                            ? () => pnp.updateConfig(cfg.copyWith(mrWhiteCount: cfg.mrWhiteCount + 1, preset: 'CUSTOM'))
                            : null,
                        icon: const Icon(Icons.add_circle_outline),
                      ),
                    ],
                  ),
                ],
              ),
              const SizedBox(height: 8),
              const Text('CATEGORY', style: TextStyle(color: Colors.white54, fontSize: 12, fontWeight: FontWeight.bold)),
              Wrap(
                spacing: 6,
                children: AppConstants.wordCategories.map((cat) {
                  return ChoiceChip(
                    label: Text(cat),
                    selected: cfg.category == cat,
                    onSelected: (_) => pnp.updateConfig(cfg.copyWith(category: cat)),
                  );
                }).toList(),
              ),
              TextButton.icon(
                onPressed: () => _showCustomPackDialog(context, pnp),
                icon: const Icon(Icons.edit_note),
                label: Text('Custom Word Pack (${cfg.customWords.length} pairs)'),
              ),
              SwitchListTile.adaptive(
                title: const Text('Show Roles?', style: TextStyle(color: Colors.white)),
                value: cfg.showRole,
                onChanged: (v) => pnp.updateConfig(cfg.copyWith(showRole: v)),
              ),
              SwitchListTile.adaptive(
                title: const Text('Verbal Clues Mode', style: TextStyle(color: Colors.white)),
                value: cfg.verbalMode,
                onChanged: (v) => pnp.updateConfig(cfg.copyWith(verbalMode: v, preset: 'CUSTOM')),
              ),
              SwitchListTile.adaptive(
                title: const Text('Pre-Vote Discussion', style: TextStyle(color: Colors.white)),
                value: cfg.discussionEnabled,
                onChanged: (v) => pnp.updateConfig(
                  cfg.copyWith(
                    discussionEnabled: v,
                    discussionTimerSeconds: v ? cfg.discussionTimerSeconds : 0,
                    preset: 'CUSTOM',
                  ),
                ),
              ),
              SwitchListTile.adaptive(
                title: const Text('First Speaker Never gLiTcH', style: TextStyle(color: Colors.white)),
                value: cfg.firstSpeakerNeverGlitch,
                onChanged: (v) => pnp.updateConfig(cfg.copyWith(firstSpeakerNeverGlitch: v, preset: 'CUSTOM')),
              ),
              SwitchListTile.adaptive(
                title: const Text('The gLiTcH Last Guess', style: TextStyle(color: Colors.white)),
                value: cfg.glitchLastGuess,
                onChanged: (v) => pnp.updateConfig(cfg.copyWith(glitchLastGuess: v, preset: 'CUSTOM')),
              ),
              _buildTimerChips(
                'Turn Timer',
                cfg.turnTimerSeconds,
                (sec) => pnp.updateConfig(cfg.copyWith(turnTimerSeconds: sec, preset: 'CUSTOM')),
              ),
              _buildTimerChips(
                'Discussion Timer',
                cfg.discussionTimerSeconds,
                (sec) => pnp.updateConfig(
                  cfg.copyWith(
                    discussionTimerSeconds: sec,
                    discussionEnabled: sec > 0 ? true : cfg.discussionEnabled,
                    preset: 'CUSTOM',
                  ),
                ),
              ),
              _buildTimerChips(
                'Vote Timer',
                cfg.voteTimerSeconds,
                (sec) => pnp.updateConfig(cfg.copyWith(voteTimerSeconds: sec, preset: 'CUSTOM')),
              ),
              _buildTimerChips(
                'gLiTcH Guess Timer',
                cfg.glitchGuessTimerSeconds,
                (sec) => pnp.updateConfig(cfg.copyWith(glitchGuessTimerSeconds: sec, preset: 'CUSTOM')),
              ),
              if (pnp.errorMessage != null)
                Padding(
                  padding: const EdgeInsets.only(top: 12),
                  child: Text(pnp.errorMessage!, style: const TextStyle(color: Colors.redAccent)),
                ),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.all(16),
          child: SizedBox(
            width: double.infinity,
            child: ElevatedButton(
              onPressed: () => pnp.startMatch(),
              child: const Text('START PASS & PLAY'),
            ),
          ),
        ),
      ],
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
              return ChoiceChip(
                label: Text(sec == 0 ? 'Off' : '${sec}s'),
                selected: currentValue == sec,
                onSelected: (_) => onChanged(sec),
              );
            }).toList(),
          ),
        ],
      ),
    );
  }
}

class _PassAndPlayCustomPackDialog extends StatefulWidget {
  final List<List<String>> initialPairs;
  final ValueChanged<List<List<String>>> onSave;

  const _PassAndPlayCustomPackDialog({
    required this.initialPairs,
    required this.onSave,
  });

  @override
  State<_PassAndPlayCustomPackDialog> createState() =>
      _PassAndPlayCustomPackDialogState();
}

class _PassAndPlayCustomPackDialogState
    extends State<_PassAndPlayCustomPackDialog> {
  late final TextEditingController _bulkController;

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
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      backgroundColor: AppTheme.surface,
      title: const Text('Custom Word Pack', style: TextStyle(color: Colors.white)),
      content: TextField(
        controller: _bulkController,
        maxLines: 6,
        style: const TextStyle(color: Colors.white),
        decoration: const InputDecoration(
          hintText: 'Pizza, Pasta\nSun, Moon',
          filled: true,
          fillColor: Colors.black26,
          border: OutlineInputBorder(),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        ElevatedButton(
          onPressed: () {
            final pairs = WordPacks.parseBulkCustomWords(_bulkController.text);
            widget.onSave(pairs);
            Navigator.pop(context);
          },
          child: const Text('Save'),
        ),
      ],
    );
  }
}
