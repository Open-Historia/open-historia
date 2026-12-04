//! Colours: what the flag document stores (`#rrggbb`) and the SVG colour syntaxes an imported
//! flag may use (hex, `rgb()`, and the CSS colour keywords, a closed set defined by CSS).

/// A colour as the document stores it: lowercase `#rrggbb`. `None` for anything else.
pub fn normalize(value: &str) -> Option<String> {
    parse(value).map(|(r, g, b)| format!("#{r:02x}{g:02x}{b:02x}"))
}

/// Red, green and blue of an SVG colour value, or `None` when it is not one (including `none`,
/// `currentColor` and paint servers).
pub fn parse(value: &str) -> Option<(u8, u8, u8)> {
    let v = value.trim();
    if let Some(hex) = v.strip_prefix('#') {
        return parse_hex(hex);
    }
    let lower = v.to_ascii_lowercase();
    if let Some(args) = lower.strip_prefix("rgb(").or_else(|| lower.strip_prefix("rgba(")).and_then(|s| s.strip_suffix(')')) {
        return parse_rgb(args);
    }
    named(&lower)
}

fn parse_hex(hex: &str) -> Option<(u8, u8, u8)> {
    if !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let digit = |i: usize| u8::from_str_radix(hex.get(i..i + 1)?, 16).ok();
    let pair = |i: usize| u8::from_str_radix(hex.get(i..i + 2)?, 16).ok();
    match hex.len() {
        3 | 4 => Some((digit(0)? * 17, digit(1)? * 17, digit(2)? * 17)),
        6 | 8 => Some((pair(0)?, pair(2)?, pair(4)?)),
        _ => None,
    }
}

fn parse_rgb(args: &str) -> Option<(u8, u8, u8)> {
    let parts: Vec<&str> = args.split(|c: char| c == ',' || c == '/' || c.is_whitespace()).filter(|s| !s.is_empty()).collect();
    if parts.len() < 3 {
        return None;
    }
    let channel = |s: &str| -> Option<u8> {
        if let Some(p) = s.strip_suffix('%') {
            let f: f64 = p.parse().ok()?;
            f.is_finite().then(|| (f.clamp(0.0, 100.0) * 2.55).round() as u8)
        } else {
            let f: f64 = s.parse().ok()?;
            f.is_finite().then(|| f.clamp(0.0, 255.0).round() as u8)
        }
    };
    Some((channel(parts[0])?, channel(parts[1])?, channel(parts[2])?))
}

/// The CSS colour keywords (CSS Color Module Level 4, section 6.1).
const NAMED: &str = "aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 \
black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 \
chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff \
darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b \
darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a \
darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 \
deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 \
forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 \
greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c \
lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff \
lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a \
lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 \
lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd \
mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a \
mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 \
navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 \
palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f \
pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 \
saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb \
slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 \
thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 \
yellowgreen 9acd32";

fn named(name: &str) -> Option<(u8, u8, u8)> {
    let mut words = NAMED.split_whitespace();
    while let (Some(n), Some(hex)) = (words.next(), words.next()) {
        if n == name {
            return parse_hex(hex);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn syntaxes() {
        assert_eq!(normalize("#FFF").as_deref(), Some("#ffffff"));
        assert_eq!(normalize("#Ce1126").as_deref(), Some("#ce1126"));
        assert_eq!(normalize("rgb(255, 0, 10)").as_deref(), Some("#ff000a"));
        assert_eq!(normalize("rgb(100%,0%,0%)").as_deref(), Some("#ff0000"));
        assert_eq!(normalize("Navy").as_deref(), Some("#000080"));
        assert_eq!(normalize("yellowgreen").as_deref(), Some("#9acd32"));
        assert_eq!(normalize("none"), None);
        assert_eq!(normalize("url(#g)"), None);
        assert_eq!(normalize("#12345"), None);
        assert_eq!(normalize("#ggg"), None);
    }
}
