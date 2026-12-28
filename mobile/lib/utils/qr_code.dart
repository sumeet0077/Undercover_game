import 'dart:convert';
import 'package:flutter/material.dart';

/// Zero-dependency ISO/IEC 18004 Byte-mode QR code generator (Error Correction Level L, Versions 1-6).
class QrCodeMatrix {
  final int size;
  final List<List<bool>> modules;

  const QrCodeMatrix({required this.size, required this.modules});

  // Capacity (data codewords) for Versions 1..6 at ECC Level L
  static const List<int> _dataCodewordsL = [0, 19, 34, 55, 80, 108, 136];
  static const List<int> _ecCodewordsL = [0, 7, 10, 15, 20, 26, 18];
  static const List<int> _blocksL = [0, 1, 1, 1, 1, 1, 2];

  static final List<int> _gfExp = List<int>.filled(512, 0);
  static final List<int> _gfLog = List<int>.filled(256, 0);
  static bool _gfReady = false;

  static void _initGf() {
    if (_gfReady) return;
    int x = 1;
    for (int i = 0; i < 255; i++) {
      _gfExp[i] = x;
      _gfLog[x] = i;
      x <<= 1;
      if ((x & 0x100) != 0) {
        x ^= 0x11D;
      }
    }
    for (int i = 255; i < 512; i++) {
      _gfExp[i] = _gfExp[i - 255];
    }
    _gfReady = true;
  }

  static int _gfMul(int a, int b) {
    if (a == 0 || b == 0) return 0;
    return _gfExp[_gfLog[a] + _gfLog[b]];
  }

  static List<int> _rsGeneratorPoly(int degree) {
    _initGf();
    List<int> poly = [1];
    for (int i = 0; i < degree; i++) {
      final next = List<int>.filled(poly.length + 1, 0);
      final factor = _gfExp[i];
      for (int j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= _gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  static List<int> _rsComputeEc(List<int> data, int ecCount) {
    final gen = _rsGeneratorPoly(ecCount);
    final res = List<int>.filled(data.length + ecCount, 0);
    for (int i = 0; i < data.length; i++) {
      res[i] = data[i];
    }
    for (int i = 0; i < data.length; i++) {
      final coef = res[i];
      if (coef != 0) {
        for (int j = 1; j < gen.length; j++) {
          res[i + j] ^= _gfMul(gen[j], coef);
        }
      }
    }
    return res.sublist(data.length);
  }

  factory QrCodeMatrix.encode(String text) {
    final bytes = utf8.encode(text);

    // Choose minimum version 1..6 for Byte mode at ECC L
    int version = 1;
    while (version <= 6) {
      final maxBytes = _dataCodewordsL[version] - 2; // 4-bit mode + 8-bit count + 4-bit term ~= 2 bytes overhead
      if (bytes.length <= maxBytes) break;
      version++;
    }
    if (version > 6) {
      throw ArgumentError('QR payload too long for versions 1-6: ${bytes.length} bytes');
    }

    final totalDataCodewords = _dataCodewordsL[version];
    final bits = <int>[];

    void pushBits(int value, int count) {
      for (int i = count - 1; i >= 0; i--) {
        bits.add((value >> i) & 1);
      }
    }

    // Mode indicator: Byte (0100)
    pushBits(0x4, 4);
    // Character count indicator (8 bits for versions 1..9)
    pushBits(bytes.length, 8);
    for (final b in bytes) {
      pushBits(b, 8);
    }

    final maxBits = totalDataCodewords * 8;
    final termLen = (maxBits - bits.length).clamp(0, 4);
    pushBits(0, termLen);
    while (bits.length % 8 != 0) {
      bits.add(0);
    }

    final dataCodewords = <int>[];
    for (int i = 0; i < bits.length; i += 8) {
      int cw = 0;
      for (int j = 0; j < 8; j++) {
        cw = (cw << 1) | bits[i + j];
      }
      dataCodewords.add(cw);
    }

    int padToggle = 0;
    while (dataCodewords.length < totalDataCodewords) {
      dataCodewords.add(padToggle == 0 ? 0xEC : 0x11);
      padToggle ^= 1;
    }

    // Error correction blocks
    final numBlocks = _blocksL[version];
    final ecPerBlock = _ecCodewordsL[version];
    final blockSize = totalDataCodewords ~/ numBlocks;
    final dataBlocks = <List<int>>[];
    final ecBlocks = <List<int>>[];

    for (int b = 0; b < numBlocks; b++) {
      final block = dataCodewords.sublist(b * blockSize, (b + 1) * blockSize);
      dataBlocks.add(block);
      ecBlocks.add(_rsComputeEc(block, ecPerBlock));
    }

    final interleaved = <int>[];
    for (int i = 0; i < blockSize; i++) {
      for (int b = 0; b < numBlocks; b++) {
        interleaved.add(dataBlocks[b][i]);
      }
    }
    for (int i = 0; i < ecPerBlock; i++) {
      for (int b = 0; b < numBlocks; b++) {
        interleaved.add(ecBlocks[b][i]);
      }
    }

    final codeBits = <int>[];
    for (final cw in interleaved) {
      for (int i = 7; i >= 0; i--) {
        codeBits.add((cw >> i) & 1);
      }
    }
    // Remainder bits for versions 2..6 is 7 bits
    final remainderBits = version >= 2 ? 7 : 0;
    for (int i = 0; i < remainderBits; i++) {
      codeBits.add(0);
    }

    final size = 17 + 4 * version;
    final matrix = List.generate(size, (_) => List<bool>.filled(size, false));
    final isFunction = List.generate(size, (_) => List<bool>.filled(size, false));

    void setFunc(int r, int c, bool dark) {
      matrix[r][c] = dark;
      isFunction[r][c] = true;
    }

    void drawFinder(int top, int left) {
      for (int dy = -1; dy <= 7; dy++) {
        for (int dx = -1; dx <= 7; dx++) {
          final r = top + dy;
          final c = left + dx;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          final in7 = dy >= 0 && dy <= 6 && dx >= 0 && dx <= 6;
          final dark = in7 &&
              (dy == 0 ||
                  dy == 6 ||
                  dx == 0 ||
                  dx == 6 ||
                  (dy >= 2 && dy <= 4 && dx >= 2 && dx <= 4));
          setFunc(r, c, dark);
        }
      }
    }

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Alignment pattern for versions 2..6
    if (version >= 2) {
      final pos = size - 7;
      for (int dy = -2; dy <= 2; dy++) {
        for (int dx = -2; dx <= 2; dx++) {
          final dark = dy.abs() == 2 || dx.abs() == 2 || (dy == 0 && dx == 0);
          setFunc(pos + dy, pos + dx, dark);
        }
      }
    }

    // Timing patterns
    for (int i = 8; i < size - 8; i++) {
      if (!isFunction[6][i]) setFunc(6, i, i % 2 == 0);
      if (!isFunction[i][6]) setFunc(i, 6, i % 2 == 0);
    }

    // Dark module
    setFunc(size - 8, 8, true);

    // Reserve format info slots
    for (int i = 0; i < 9; i++) {
      if (!isFunction[8][i]) isFunction[8][i] = true;
      if (!isFunction[i][8]) isFunction[i][8] = true;
    }
    for (int i = 0; i < 8; i++) {
      if (!isFunction[8][size - 1 - i]) isFunction[8][size - 1 - i] = true;
      if (i < 7 && !isFunction[size - 1 - i][8]) isFunction[size - 1 - i][8] = true;
    }

    // Place data bits zig-zag upward/downward
    int bitIdx = 0;
    int col = size - 1;
    bool upward = true;
    while (col > 0) {
      if (col == 6) col--;
      for (int step = 0; step < size; step++) {
        final r = upward ? (size - 1 - step) : step;
        for (int dx = 0; dx < 2; dx++) {
          final c = col - dx;
          if (!isFunction[r][c]) {
            matrix[r][c] = bitIdx < codeBits.length ? codeBits[bitIdx] == 1 : false;
            bitIdx++;
          }
        }
      }
      upward = !upward;
      col -= 2;
    }

    // Evaluate masks 0..7 and select lowest penalty
    int bestMask = 0;
    int bestPenalty = 1 << 30;
    List<List<bool>>? bestMatrix;

    for (int mask = 0; mask < 8; mask++) {
      final candidate = List.generate(
        size,
        (r) => List.generate(size, (c) {
          final bit = matrix[r][c];
          if (isFunction[r][c]) return bit;
          return _maskBit(mask, r, c) ? !bit : bit;
        }),
      );
      _applyFormatInfo(candidate, mask, size);
      final penalty = _computePenalty(candidate, size);
      if (penalty < bestPenalty) {
        bestPenalty = penalty;
        bestMask = mask;
        bestMatrix = candidate;
      }
    }

    final finalMatrix = bestMatrix!;
    _applyFormatInfo(finalMatrix, bestMask, size);
    return QrCodeMatrix(size: size, modules: finalMatrix);
  }

  static bool _maskBit(int mask, int r, int c) {
    switch (mask) {
      case 0:
        return (r + c) % 2 == 0;
      case 1:
        return r % 2 == 0;
      case 2:
        return c % 3 == 0;
      case 3:
        return (r + c) % 3 == 0;
      case 4:
        return ((r ~/ 2) + (c ~/ 3)) % 2 == 0;
      case 5:
        return ((r * c) % 2) + ((r * c) % 3) == 0;
      case 6:
        return (((r * c) % 2) + ((r * c) % 3)) % 2 == 0;
      default:
        return (((r + c) % 2) + ((r * c) % 3)) % 2 == 0;
    }
  }

  static void _applyFormatInfo(List<List<bool>> m, int mask, int size) {
    // ECC L = 01
    final data = (0x01 << 3) | mask;
    int rem = data << 10;
    const gen = 0x537;
    for (int i = 14; i >= 10; i--) {
      if ((rem & (1 << i)) != 0) {
        rem ^= gen << (i - 10);
      }
    }
    final formatBits = ((data << 10) | rem) ^ 0x5412;

    void setModule(int r, int c, bool bit) {
      m[r][c] = bit;
    }

    for (int i = 0; i < 15; i++) {
      final bit = ((formatBits >> i) & 1) == 1;
      // Copy 1 (around top-left finder)
      if (i < 6) {
        setModule(i, 8, bit);
      } else if (i == 6) {
        setModule(7, 8, bit);
      } else if (i == 7) {
        setModule(8, 8, bit);
      } else if (i == 8) {
        setModule(8, 7, bit);
      } else {
        setModule(8, 14 - i, bit);
      }

      // Copy 2 (top-right & bottom-left finders)
      if (i < 8) {
        setModule(8, size - 1 - i, bit);
      } else {
        setModule(size - 15 + i, 8, bit);
      }
    }
  }

  static int _computePenalty(List<List<bool>> m, int size) {
    int penalty = 0;
    for (int r = 0; r < size; r++) {
      int run = 1;
      for (int c = 1; c < size; c++) {
        if (m[r][c] == m[r][c - 1]) {
          run++;
        } else {
          if (run >= 5) penalty += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) penalty += 3 + (run - 5);
    }
    for (int c = 0; c < size; c++) {
      int run = 1;
      for (int r = 1; r < size; r++) {
        if (m[r][c] == m[r - 1][c]) {
          run++;
        } else {
          if (run >= 5) penalty += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) penalty += 3 + (run - 5);
    }
    return penalty;
  }
}

class QrCodePainter extends CustomPainter {
  final QrCodeMatrix matrix;
  final Color foregroundColor;
  final Color backgroundColor;

  const QrCodePainter({
    required this.matrix,
    this.foregroundColor = Colors.black,
    this.backgroundColor = Colors.white,
  });

  static const int quietZone = 4;

  @override
  void paint(Canvas canvas, Size size) {
    final bgPaint = Paint()..color = backgroundColor;
    canvas.drawRect(Offset.zero & size, bgPaint);

    final fgPaint = Paint()..color = foregroundColor;
    final total = matrix.size + quietZone * 2;
    final cell = size.width / total;

    for (int r = 0; r < matrix.size; r++) {
      for (int c = 0; c < matrix.size; c++) {
        if (matrix.modules[r][c]) {
          canvas.drawRect(
            Rect.fromLTWH(
              (c + quietZone) * cell,
              (r + quietZone) * cell,
              cell + 0.3,
              cell + 0.3,
            ),
            fgPaint,
          );
        }
      }
    }
  }

  @override
  bool shouldRepaint(covariant QrCodePainter oldDelegate) {
    return oldDelegate.matrix != matrix ||
        oldDelegate.foregroundColor != foregroundColor ||
        oldDelegate.backgroundColor != backgroundColor;
  }
}

class QrCodeWidget extends StatelessWidget {
  final String data;
  final double size;

  const QrCodeWidget({
    super.key,
    required this.data,
    this.size = 180,
  });

  @override
  Widget build(BuildContext context) {
    try {
      final matrix = QrCodeMatrix.encode(data);
      return ClipRRect(
        borderRadius: BorderRadius.circular(12),
        child: CustomPaint(
          size: Size.square(size),
          painter: QrCodePainter(matrix: matrix),
        ),
      );
    } catch (_) {
      return SizedBox(
        width: size,
        height: size,
        child: const Center(
          child: Padding(
            padding: EdgeInsets.all(12),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.qr_code_2, size: 42, color: Colors.black54),
                SizedBox(height: 8),
                Text(
                  'Invite URL too long for QR code — use Copy Link below',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    color: Colors.black87,
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],
            ),
          ),
        ),
      );
    }
  }
}
