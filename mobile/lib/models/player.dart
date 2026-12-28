import '../core/constants.dart';

class Player {
  final String id;
  final String name;
  final bool isHost;
  final bool isAlive;
  final String avatar;
  final String? role; // Only visible if it's YOU or GAMEOVER
  final String? word; // Only visible if it's YOU or GAMEOVER
  final bool inLobby; // Track individual return status
  final bool isSpectator;
  final bool isEliminated;
  final bool isConnected;
  final bool isKicked;

  Player({
    required this.id,
    required this.name,
    required this.isHost,
    required this.isAlive,
    required this.avatar,
    this.role,
    this.word,
    this.inLobby = false,
    this.isSpectator = false,
    this.isEliminated = false,
    this.isConnected = true,
    this.isKicked = false,
  });

  String get avatarDisplay => avatar;

  static String resolveAvatar(dynamic rawAvatar) {
    final len = AppConstants.canonicalAvatars.length;
    if (rawAvatar is int) {
      final idx = ((rawAvatar % len) + len) % len;
      return AppConstants.canonicalAvatars[idx];
    } else if (rawAvatar is num) {
      final rawInt = rawAvatar.toInt();
      final idx = ((rawInt % len) + len) % len;
      return AppConstants.canonicalAvatars[idx];
    } else if (rawAvatar is String && rawAvatar.trim().isNotEmpty) {
      final trimmed = rawAvatar.trim();
      final asInt = int.tryParse(trimmed);
      if (asInt != null) {
        final idx = ((asInt % len) + len) % len;
        return AppConstants.canonicalAvatars[idx];
      }
      return trimmed;
    }
    return '👤';
  }

  factory Player.fromJson(Map<String, dynamic> json) {
    return Player(
      id: (json['id'] ?? '').toString(),
      name: (json['name'] ?? '').toString(),
      isHost: json['isHost'] as bool? ?? false,
      isAlive: json['isAlive'] as bool? ?? true,
      avatar: resolveAvatar(json['avatar']),
      role: json['role'] as String?,
      word: json['word'] as String?,
      inLobby: json['inLobby'] as bool? ?? false,
      isSpectator: json['isSpectator'] as bool? ?? false,
      isEliminated: json['isEliminated'] as bool? ?? false,
      isConnected: json['isConnected'] as bool? ?? true,
      isKicked: json['isKicked'] as bool? ?? false,
    );
  }

  Player copyWith({
    String? id,
    String? name,
    bool? isHost,
    bool? isAlive,
    String? avatar,
    String? role,
    String? word,
    bool? inLobby,
    bool? isSpectator,
    bool? isEliminated,
    bool? isConnected,
    bool? isKicked,
  }) {
    return Player(
      id: id ?? this.id,
      name: name ?? this.name,
      isHost: isHost ?? this.isHost,
      isAlive: isAlive ?? this.isAlive,
      avatar: avatar ?? this.avatar,
      role: role ?? this.role,
      word: word ?? this.word,
      inLobby: inLobby ?? this.inLobby,
      isSpectator: isSpectator ?? this.isSpectator,
      isEliminated: isEliminated ?? this.isEliminated,
      isConnected: isConnected ?? this.isConnected,
      isKicked: isKicked ?? this.isKicked,
    );
  }
}
