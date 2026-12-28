import 'package:flutter/foundation.dart';
import 'package:socket_io_client/socket_io_client.dart' as io;
import '../core/constants.dart';

class SocketService {
  io.Socket? _socket;
  bool _isConnected = false;
  String _activeUrl = AppConstants.defaultBaseUrl;
  final Map<String, List<Function(dynamic)>> _listeners = {};

  bool get isConnected => _isConnected;
  String? get socketId => _socket?.id;
  String get activeUrl => _activeUrl;

  // Singleton
  static final SocketService _instance = SocketService._internal();
  factory SocketService() => _instance;
  SocketService._internal();

  void initSocket({String? url}) {
    if (url != null && url.trim().isNotEmpty) {
      _activeUrl = url.trim();
    }
    _createSocket(_activeUrl);
  }

  void reconnectTo(String url) {
    final trimmed = url.trim();
    if (trimmed.isEmpty) return;
    _activeUrl = trimmed;
    _disposeSocket();
    _createSocket(_activeUrl);
  }

  void _disposeSocket() {
    if (_socket != null) {
      try {
        _socket!.clearListeners();
        _socket!.disconnect();
        _socket!.dispose();
      } catch (e) {
        debugPrint('Socket dispose warning: $e');
      }
      _socket = null;
    }
    _isConnected = false;
  }

  void _createSocket(String url) {
    final socket = io.io(url, <String, dynamic>{
      'transports': ['websocket', 'polling'],
      'autoConnect': true,
      'reconnection': true,
      'reconnectionAttempts': double.infinity,
      'reconnectionDelay': 2000,
    });

    socket.onConnect((_) {
      debugPrint('Socket Connected: ${socket.id}');
      _isConnected = true;
    });

    socket.onDisconnect((_) {
      debugPrint('Socket Disconnected');
      _isConnected = false;
    });

    socket.onConnectError((data) {
      debugPrint('Socket Connect Error: $data');
      _isConnected = false;
    });

    socket.onReconnect((_) {
      debugPrint('Socket Reconnected');
      _isConnected = true;
    });

    // Re-bind all registered listeners
    _listeners.forEach((event, callbacks) {
      for (final cb in callbacks) {
        socket.on(event, cb);
      }
    });

    _socket = socket;
  }

  void connect() {
    if (_socket == null) {
      _createSocket(_activeUrl);
      return;
    }
    if (!_socket!.connected) {
      _socket!.connect();
    }
  }

  void disconnect() {
    if (_socket != null && _socket!.connected) {
      _socket!.disconnect();
    }
    _isConnected = false;
  }

  void emit(String event, [dynamic data]) {
    _socket?.emit(event, data);
  }

  void emitWithAck(String event, dynamic data, Function(dynamic) ack) {
    _socket?.emitWithAck(event, data, ack: ack);
  }

  void on(String event, Function(dynamic) callback) {
    _listeners.putIfAbsent(event, () => []).add(callback);
    _socket?.on(event, callback);
  }

  void off(String event, [Function(dynamic)? callback]) {
    if (callback == null) {
      _listeners.remove(event);
      _socket?.off(event);
    } else {
      final list = _listeners[event];
      if (list != null) {
        list.remove(callback);
        if (list.isEmpty) {
          _listeners.remove(event);
        }
      }
      _socket?.off(event, callback);
    }
  }
}
