import '../core/constants.dart';

class RoomInviteDetails {
  final String? roomId;
  final String? serverUrl;

  const RoomInviteDetails({this.roomId, this.serverUrl});
}

String? _normalizeServerUrl(String? rawServer) {
  if (rawServer == null) return null;
  final trimmed = rawServer.trim().replaceAll(RegExp(r'/+$'), '');
  if (trimmed.isEmpty) return null;
  final uri = Uri.tryParse(trimmed);
  if (uri == null || !uri.hasScheme) return null;
  final scheme = uri.scheme.toLowerCase();
  if ((scheme == 'http' || scheme == 'https') && uri.host.isNotEmpty) {
    return trimmed;
  }
  return null;
}

RoomInviteDetails parseRoomInviteDetails(String? rawInput) {
  if (rawInput == null) return const RoomInviteDetails();
  final trimmed = rawInput.trim();
  if (trimmed.isEmpty) return const RoomInviteDetails();

  // Try parsing as URI (sigmabluff://join?room=ABCD12&server=... or https://...?room=ABCD12)
  final uri = Uri.tryParse(trimmed);
  if (uri != null &&
      (uri.hasScheme || trimmed.contains('room=') || trimmed.contains('code='))) {
    final serverUrl = _normalizeServerUrl(uri.queryParameters['server']);
    final roomParam = uri.queryParameters['room'] ?? uri.queryParameters['code'];
    if (roomParam != null && roomParam.trim().isNotEmpty) {
      return RoomInviteDetails(
        roomId: _normalizeRoomCode(roomParam),
        serverUrl: serverUrl,
      );
    }
    if (uri.scheme == AppConstants.deepLinkScheme && uri.pathSegments.isNotEmpty) {
      final seg = uri.pathSegments.last;
      if (seg.toLowerCase() != 'join') {
        return RoomInviteDetails(
          roomId: _normalizeRoomCode(seg),
          serverUrl: serverUrl,
        );
      }
    }
    if (serverUrl != null) {
      final match = RegExp(r'[?&](?:room|code)=([A-Za-z0-9]{4,12})', caseSensitive: false)
          .firstMatch(trimmed);
      if (match != null) {
        return RoomInviteDetails(
          roomId: _normalizeRoomCode(match.group(1)!),
          serverUrl: serverUrl,
        );
      }
    }
  }

  // Query-like fallback if raw text contains ?room=CODE or ?code=CODE
  final match = RegExp(r'[?&](?:room|code)=([A-Za-z0-9]{4,12})', caseSensitive: false)
      .firstMatch(trimmed);
  if (match != null) {
    return RoomInviteDetails(roomId: _normalizeRoomCode(match.group(1)!));
  }

  return RoomInviteDetails(roomId: _normalizeRoomCode(trimmed));
}

String? parseRoomInvite(String? rawInput) {
  return parseRoomInviteDetails(rawInput).roomId;
}

String? _normalizeRoomCode(String candidate) {
  final cleaned = candidate.trim().toUpperCase();
  if (RegExp(r'^[A-Z0-9]{4,12}$').hasMatch(cleaned)) {
    return cleaned;
  }
  return null;
}

String buildDeepLink(String roomId, {String? serverUrl}) {
  final base = '${AppConstants.deepLinkScheme}://join?room=${roomId.trim().toUpperCase()}';
  final normalizedServer = _normalizeServerUrl(serverUrl);
  if (normalizedServer != null) {
    return '$base&server=${Uri.encodeComponent(normalizedServer)}';
  }
  return base;
}

String buildWebInviteLink(String roomId, {String? serverUrl}) {
  final baseOrigin = AppConstants.defaultWebUrl.trim().replaceAll(RegExp(r'/+$'), '');
  final base = '$baseOrigin/?room=${roomId.trim().toUpperCase()}';
  final normalizedServer = _normalizeServerUrl(serverUrl);
  if (normalizedServer != null) {
    return '$base&server=${Uri.encodeComponent(normalizedServer)}';
  }
  return base;
}
