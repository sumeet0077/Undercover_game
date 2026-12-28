import 'dart:math' as math;
import '../data/word_packs.dart';

class RoomConfig {
  final int ucCount;
  final int mrWhiteCount;
  final bool showRole;
  final int turnTimerSeconds;
  final int voteTimerSeconds;
  final int discussionTimerSeconds;
  final int glitchGuessTimerSeconds;
  final bool discussionEnabled;
  final String category;
  final List<List<String>> customWords;
  final int customWordCount;
  final bool verbalMode;
  final bool firstSpeakerNeverGlitch;
  final bool glitchLastGuess;
  final String preset;

  const RoomConfig({
    this.ucCount = 1,
    this.mrWhiteCount = 0,
    this.showRole = false,
    this.turnTimerSeconds = 0,
    this.voteTimerSeconds = 0,
    this.discussionTimerSeconds = 0,
    this.glitchGuessTimerSeconds = 0,
    this.discussionEnabled = false,
    this.category = 'ALL',
    this.customWords = const [],
    this.customWordCount = 0,
    this.verbalMode = false,
    this.firstSpeakerNeverGlitch = true,
    this.glitchLastGuess = true,
    this.preset = 'CUSTOM',
  });

  static int _normalizeTimer(dynamic value) {
    if (value == null) return 0;
    if (value is num) {
      final int v = value.toInt();
      if (v <= 0) return 0;
      return v.clamp(15, 180);
    }
    if (value is String) {
      final trimmed = value.trim().toLowerCase();
      if (trimmed.isEmpty || trimmed == 'off') return 0;
      final parsed = int.tryParse(trimmed);
      if (parsed == null || parsed <= 0) return 0;
      return parsed.clamp(15, 180);
    }
    return 0;
  }

  factory RoomConfig.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const RoomConfig();

    final rawCustom = json['customWords'] as List? ?? const [];
    final parsedCustom = WordPacks.sanitizeCustomWords(rawCustom);

    int discussionTimer = _normalizeTimer(json['discussionTimerSeconds']);
    final rawDiscussionEnabled = json['discussionEnabled'];
    final bool discussionEnabled;
    if (rawDiscussionEnabled == false) {
      discussionEnabled = false;
      discussionTimer = 0;
    } else if (rawDiscussionEnabled == true) {
      discussionEnabled = true;
    } else {
      discussionEnabled = discussionTimer > 0;
    }

    return RoomConfig(
      ucCount: (json['ucCount'] as num?)?.toInt() ?? 1,
      mrWhiteCount: (json['mrWhiteCount'] as num?)?.toInt() ?? 0,
      showRole: json['showRole'] as bool? ?? false,
      turnTimerSeconds: _normalizeTimer(json['turnTimerSeconds']),
      voteTimerSeconds: _normalizeTimer(json['voteTimerSeconds']),
      discussionTimerSeconds: discussionTimer,
      glitchGuessTimerSeconds: _normalizeTimer(json['glitchGuessTimerSeconds']),
      discussionEnabled: discussionEnabled,
      category: (json['category'] as String? ?? 'ALL').toUpperCase(),
      customWords: parsedCustom,
      customWordCount: (json['customWordCount'] as num?)?.toInt() ?? parsedCustom.length,
      verbalMode: json['verbalMode'] as bool? ?? false,
      firstSpeakerNeverGlitch: json['firstSpeakerNeverGlitch'] as bool? ?? true,
      glitchLastGuess: json['glitchLastGuess'] as bool? ?? true,
      preset: (json['preset'] as String? ?? 'CUSTOM').toUpperCase(),
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'ucCount': ucCount,
      'mrWhiteCount': mrWhiteCount,
      'showRole': showRole,
      'turnTimerSeconds': turnTimerSeconds,
      'voteTimerSeconds': voteTimerSeconds,
      'discussionTimerSeconds': discussionTimerSeconds,
      'glitchGuessTimerSeconds': glitchGuessTimerSeconds,
      'discussionEnabled': discussionEnabled || discussionTimerSeconds > 0,
      'category': category,
      'customWords': customWords,
      'customWordCount': customWords.isNotEmpty ? customWords.length : customWordCount,
      'verbalMode': verbalMode,
      'firstSpeakerNeverGlitch': firstSpeakerNeverGlitch,
      'glitchLastGuess': glitchLastGuess,
      'preset': preset,
    };
  }

  static int maxImpostersFor(int playerCount) {
    return math.max(1, (math.max(3, playerCount) - 1) ~/ 2);
  }

  RoomConfig bounded(int playerCount) {
    final int maxImposters = maxImpostersFor(playerCount);
    int uc = math.max(0, ucCount);
    int mw = math.max(0, mrWhiteCount);

    if (uc + mw < 1) {
      uc = 1;
      mw = 0;
    }
    if (uc + mw > maxImposters) {
      mw = math.min(mw, maxImposters);
      uc = math.min(uc, maxImposters - mw);
      if (uc + mw < 1) {
        uc = 1;
        mw = 0;
      }
    }
    return copyWith(ucCount: uc, mrWhiteCount: mw);
  }

  RoomConfig applyPreset(String newPreset, int playerCount) {
    final upper = newPreset.toUpperCase();
    switch (upper) {
      case 'CLASSIC':
        return copyWith(
          preset: 'CLASSIC',
          ucCount: playerCount >= 7 ? 2 : 1,
          mrWhiteCount: playerCount >= 5 ? 1 : 0,
          turnTimerSeconds: 0,
          voteTimerSeconds: 0,
          discussionTimerSeconds: 0,
          glitchGuessTimerSeconds: 0,
          discussionEnabled: false,
          verbalMode: false,
          firstSpeakerNeverGlitch: true,
          glitchLastGuess: true,
        ).bounded(playerCount);
      case 'CHAOS':
        return copyWith(
          preset: 'CHAOS',
          ucCount: math.max(1, (playerCount - 1) ~/ 3),
          mrWhiteCount: playerCount >= 4 ? 1 : 0,
          turnTimerSeconds: 45,
          voteTimerSeconds: 45,
          discussionTimerSeconds: 30,
          glitchGuessTimerSeconds: 30,
          discussionEnabled: true,
          verbalMode: false,
          firstSpeakerNeverGlitch: false,
          glitchLastGuess: true,
        ).bounded(playerCount);
      case 'BLITZ':
        return copyWith(
          preset: 'BLITZ',
          ucCount: 1,
          mrWhiteCount: playerCount >= 5 ? 1 : 0,
          turnTimerSeconds: 30,
          voteTimerSeconds: 30,
          discussionTimerSeconds: 0,
          glitchGuessTimerSeconds: 30,
          discussionEnabled: false,
          verbalMode: false,
          firstSpeakerNeverGlitch: true,
          glitchLastGuess: true,
        ).bounded(playerCount);
      case 'LIVING_ROOM':
        return copyWith(
          preset: 'LIVING_ROOM',
          ucCount: playerCount >= 7 ? 2 : 1,
          mrWhiteCount: playerCount >= 5 ? 1 : 0,
          turnTimerSeconds: 0,
          voteTimerSeconds: 0,
          discussionTimerSeconds: 0,
          glitchGuessTimerSeconds: 0,
          discussionEnabled: false,
          verbalMode: true,
          firstSpeakerNeverGlitch: true,
          glitchLastGuess: true,
        ).bounded(playerCount);
      default:
        return copyWith(preset: 'CUSTOM').bounded(playerCount);
    }
  }

  RoomConfig copyWith({
    int? ucCount,
    int? mrWhiteCount,
    bool? showRole,
    int? turnTimerSeconds,
    int? voteTimerSeconds,
    int? discussionTimerSeconds,
    int? glitchGuessTimerSeconds,
    bool? discussionEnabled,
    String? category,
    List<List<String>>? customWords,
    int? customWordCount,
    bool? verbalMode,
    bool? firstSpeakerNeverGlitch,
    bool? glitchLastGuess,
    String? preset,
  }) {
    final nextDiscussionTimer = discussionEnabled == false
        ? 0
        : (discussionTimerSeconds ?? this.discussionTimerSeconds);
    final nextDiscussionEnabled = discussionEnabled == false
        ? false
        : ((discussionEnabled ?? this.discussionEnabled) || nextDiscussionTimer > 0);
    return RoomConfig(
      ucCount: ucCount ?? this.ucCount,
      mrWhiteCount: mrWhiteCount ?? this.mrWhiteCount,
      showRole: showRole ?? this.showRole,
      turnTimerSeconds: turnTimerSeconds ?? this.turnTimerSeconds,
      voteTimerSeconds: voteTimerSeconds ?? this.voteTimerSeconds,
      discussionTimerSeconds: nextDiscussionTimer,
      glitchGuessTimerSeconds: glitchGuessTimerSeconds ?? this.glitchGuessTimerSeconds,
      discussionEnabled: nextDiscussionEnabled,
      category: category ?? this.category,
      customWords: customWords ?? this.customWords,
      customWordCount: customWordCount ?? (customWords?.length ?? this.customWordCount),
      verbalMode: verbalMode ?? this.verbalMode,
      firstSpeakerNeverGlitch: firstSpeakerNeverGlitch ?? this.firstSpeakerNeverGlitch,
      glitchLastGuess: glitchLastGuess ?? this.glitchLastGuess,
      preset: preset ?? this.preset,
    );
  }
}
