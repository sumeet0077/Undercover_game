class WordPacks {
  static const Map<String, List<List<String>>> categories = {
    'EASY': [
      ['Apple', 'Pear'],
      ['Cat', 'Dog'],
      ['Coffee', 'Tea'],
      ['Sun', 'Moon'],
      ['Car', 'Truck'],
      ['Ocean', 'Lake'],
      ['Pen', 'Pencil'],
      ['Chair', 'Sofa'],
      ['Shirt', 'T-Shirt'],
      ['Shoes', 'Boots'],
      ['Football', 'Basketball'],
      ['Fork', 'Spoon'],
      ['Doctor', 'Nurse'],
      ['King', 'Queen'],
      ['Gold', 'Silver'],
      ['Milk', 'Juice'],
      ['Door', 'Window'],
      ['Phone', 'Tablet'],
      ['Laptop', 'Desktop'],
      ['Train', 'Bus'],
      ['Plane', 'Helicopter'],
      ['House', 'Apartment'],
      ['River', 'Stream'],
      ['Rain', 'Snow'],
      ['Hot', 'Cold'],
    ],
    'MEDIUM': [
      ['Facebook', 'Twitter'],
      ['Superman', 'Batman'],
      ['Guitar', 'Violin'],
      ['Beer', 'Wine'],
      ["McDonald's", 'Burger King'],
      ['Harry Potter', 'Lord of the Rings'],
      ['Tennis', 'Badminton'],
      ['Piano', 'Keyboard'],
      ['Taxi', 'Uber'],
      ['Hotel', 'Motel'],
      ['Netflix', 'YouTube'],
      ['Instagram', 'Snapchat'],
      ['iOS', 'Android'],
      ['Marvel', 'DC'],
      ['Coke', 'Pepsi'],
      ['Star Wars', 'Star Trek'],
      ['Visa', 'Mastercard'],
      ['Harvard', 'Yale'],
      ['Tokyo', 'Kyoto'],
      ['New York', 'Los Angeles'],
      ['Rome', 'Athens'],
      ['Dolphin', 'Whale'],
      ['Lion', 'Tiger'],
      ['Eagle', 'Falcon'],
      ['Shark', 'Octopus'],
      ['Rose', 'Tulip'],
      ['Diamond', 'Ruby'],
      ['Poker', 'Blackjack'],
      ['Skiing', 'Snowboarding'],
      ['Surf', 'Skate'],
    ],
    'TRICKY': [
      ['Love', 'Like'],
      ['Crocodile', 'Alligator'],
      ['Butter', 'Margarine'],
      ['Perfume', 'Cologne'],
      ['Glasses', 'Sunglasses'],
      ['Turtle', 'Tortoise'],
      ['Biscuit', 'Cookie'],
      ['Jam', 'Jelly'],
      ['Rabbit', 'Hare'],
      ['Bee', 'Wasp'],
      ['Muffin', 'Cupcake'],
      ['Pancake', 'Waffle'],
      ['Tangerine', 'Orange'],
      ['Lemon', 'Lime'],
      ['Soup', 'Stew'],
      ['Boat', 'Ship'],
      ['Street', 'Road'],
      ['Clock', 'Watch'],
      ['Jacket', 'Coat'],
      ['Hat', 'Cap'],
      ['Stairs', 'Ladder'],
      ['Pill', 'Capsule'],
      ['Fog', 'Mist'],
      ['Thunder', 'Lightning'],
      ['Cave', 'Tunnel'],
      ['Bridge', 'Overpass'],
      ['Prison', 'Jail'],
      ['Thief', 'Robber'],
      ['Smile', 'Laugh'],
      ['Cry', 'Sob'],
    ],
    'PLACES': [
      ['London', 'Paris'],
      ['Beach', 'Pool'],
      ['School', 'College'],
      ['Library', 'Bookstore'],
      ['Cinema', 'Theater'],
      ['Zoo', 'Aquarium'],
      ['Museum', 'Gallery'],
      ['Park', 'Garden'],
      ['Kitchen', 'Restaurant'],
      ['Bedroom', 'Hotel Room'],
      ['Bar', 'Club'],
      ['Church', 'Cathedral'],
      ['Castle', 'Palace'],
      ['Tent', 'Cabin'],
      ['Market', 'Supermarket'],
      ['Pharmacy', 'Hospital'],
    ],
    'CONCEPTS': [
      ['Dream', 'Nightmare'],
      ['Success', 'Victory'],
      ['Genius', 'Intelligent'],
      ['Rich', 'Wealthy'],
      ['Ghost', 'Spirit'],
      ['Knowledge', 'Wisdom'],
      ['Talent', 'Skill'],
      ['Luck', 'Destiny'],
      ['Fear', 'Anxiety'],
      ['Hope', 'Faith'],
      ['War', 'Battle'],
      ['Peace', 'Silence'],
      ['Law', 'Rule'],
      ['Fact', 'Truth'],
      ['Error', 'Mistake'],
      ['Problem', 'Puzzle'],
      ['Secret', 'Mystery'],
      ['Magic', 'Illusion'],
      ['Art', 'Design'],
      ['Music', 'Noise'],
    ],
  };

  static List<List<String>> get allPairs =>
      categories.values.expand((list) => list).toList();

  static final RegExp _bulkSeparatorRegex =
      RegExp(r'\s*(?:/|\||,|;|\t|->| - )\s*');

  static List<List<String>> sanitizeCustomWords(List<dynamic> rawPairs) {
    final List<List<String>> sanitized = [];
    final Set<String> seen = {};
    for (final item in rawPairs) {
      if (item is List && item.length >= 2) {
        var a = item[0].toString().trim();
        var b = item[1].toString().trim();
        if (a.length > 60) a = a.substring(0, 60).trim();
        if (b.length > 60) b = b.substring(0, 60).trim();
        if (a.isNotEmpty &&
            b.isNotEmpty &&
            a.toLowerCase() != b.toLowerCase()) {
          final key = '${a.toLowerCase()}::${b.toLowerCase()}';
          if (seen.add(key)) {
            sanitized.add([a, b]);
            if (sanitized.length >= 100) break;
          }
        }
      }
    }
    return sanitized;
  }

  static List<List<String>> pairsForCategory(
    String category,
    List<List<String>> customWords,
  ) {
    final upper = category.toUpperCase();
    if (upper == 'CUSTOM') {
      return sanitizeCustomWords(customWords);
    }
    if (categories.containsKey(upper)) {
      return categories[upper]!;
    }
    return allPairs;
  }

  static List<List<String>> parseBulkCustomWords(String input) {
    final List<List<String>> rawPairs = [];
    for (final rawLine in input.split('\n')) {
      final line = rawLine.trim();
      if (line.isEmpty) continue;
      final parts = line
          .split(_bulkSeparatorRegex)
          .map((s) => s.trim())
          .where((s) => s.isNotEmpty)
          .toList();
      if (parts.length >= 2) {
        rawPairs.add([parts[0], parts[1]]);
      }
    }
    return sanitizeCustomWords(rawPairs);
  }
}
