extends Control

signal finished(saved: bool)

const LEFT_WIDTH := 292.0
const RIGHT_WIDTH := 318.0
const BG := Color("#131315")
const SURFACE := Color("#1b1b1e")
const RAISED := Color("#232327")
const HEADER := Color("#0f0f11")
const LINE := Color(1, 1, 1, 0.1)
const LINE_STRONG := Color(1, 1, 1, 0.22)
const TEXT := Color("#e7e7ea")
const MUTED := Color(231 / 255.0, 231 / 255.0, 234 / 255.0, 0.6)
const FAINT := Color(231 / 255.0, 231 / 255.0, 234 / 255.0, 0.38)
const SELECTED := Color("#0e0e10")
const CHOSEN_INK := Color("#f4f4f5")
const STAGE := Color("#0b0b0d")
const DANGER_INK := Color("#fca5a5")
const DANGER_LINE := Color(239 / 255.0, 68 / 255.0, 68 / 255.0, 0.35)
const NOTICE_BG := Color(239 / 255.0, 68 / 255.0, 68 / 255.0, 0.12)
const SAVE_INK := Color("#06141b")
const BACKDROP := Color(8 / 255.0, 9 / 255.0, 11 / 255.0, 0.78)
const HANDLE_FILL := Color("#f4f4f5")
const CREATOR_MARK := "<metadata id=\"oh-flag\">"
const FLAG_HEIGHT := 600.0
const SNAP_PX := 8.0
const ADD_COLOUR := "#fcd116"
const VECTORCRAFT := "VectorCraft · github.com/storytold/vectorcraft · 50608f3cdf9f48b653efd23e2f43a705ac4c6964"
# Under public/licenses (as the web creator's About lists them): VectorCraft's notices, and every
# crate the flag creator's core links into the app (scripts/flagcraft/third-party.mjs).
const LICENCE_FILES := ["vectorcraft/NOTICE", "vectorcraft/LICENSE-MIT", "vectorcraft/LICENSE-APACHE", "flagcraft/THIRD-PARTY.txt"]
const DESKTOP_TABS := [["start", "Start"], ["symbols", "Symbols"], ["shapes", "Shapes"], ["text", "Text"], ["import", "Import"]]
const PHONE_TABS := [["start", "Start"], ["symbols", "Symbols"], ["shapes", "Shapes"], ["text", "Text"], ["import", "Import"], ["layers", "Layers"], ["edit", "Edit"]]
const TEMPLATE_NAMES := {
	"blank": "Blank", "bicolor-h": "Two stripes", "bicolor-v": "Two bands", "tricolor-h": "Three stripes", "tricolor-v": "Three bands",
	"nordic": "Nordic cross", "canton": "Canton", "saltire": "Saltire", "diagonal": "Diagonal", "border": "Border",
	"quartered": "Quartered", "chevron": "Chevron", "emblem": "Central emblem",
}
const SYMBOL_NAMES := {
	"star5": "Five-point star", "star6": "Six-point star", "star7": "Seven-point star", "star8": "Eight-point star",
	"star4": "Four-point star", "star12": "Twelve-point star", "crescent": "Crescent", "crescent-star": "Crescent and star",
	"sun": "Sun", "cross-greek": "Greek cross", "cross-latin": "Latin cross", "cross-patriarchal": "Patriarchal cross",
	"cross-pattee": "Cross pattée", "cross-maltese": "Maltese cross", "saltire": "Saltire", "crown": "Crown", "eagle": "Eagle",
	"laurel": "Laurel wreath", "shield": "Shield", "gear": "Gear", "wheel": "Wheel", "anchor": "Anchor", "tree": "Tree",
	"mountain": "Mountain", "waves": "Waves", "disc": "Disc", "ring": "Ring", "diamond": "Diamond", "triangle": "Triangle",
	"hexagon": "Hexagon",
}
const SYMBOL_CATEGORIES := [["all", "All"], ["stars", "Stars"], ["celestial", "Sun and moon"], ["crosses", "Crosses"], ["heraldry", "Heraldry"], ["emblems", "Emblems"], ["shapes", "Shapes"]]
const SHAPES := [["rect", "Rectangle"], ["ellipse", "Ellipse"], ["polygon", "Polygon"], ["star", "Star"]]
const KIND_NAMES := {"rect": "Rectangle", "ellipse": "Ellipse", "polygon": "Polygon", "star": "Star", "path": "Shape", "text": "Text", "artwork": "Artwork", "image": "Trace picture"}
const KEEP_ASPECT := ["symbol", "text", "star", "polygon", "artwork", "image"]
const ARRANGE := [["front", "Bring to front"], ["forward", "Bring forward"], ["backward", "Send backward"], ["back", "Send to back"]]
const ALIGN := [["left", "Align left", "⇤"], ["hcenter", "Centre horizontally", "↔"], ["right", "Align right", "⇥"], ["top", "Align top", "⤒"], ["vcenter", "Centre vertically", "↕"], ["bottom", "Align bottom", "⤓"]]
const COMBINE := [["unite", "Unite"], ["subtract", "Subtract"], ["intersect", "Intersect"], ["exclude", "Exclude"]]
const HANDLES := [Vector2(-1, -1), Vector2(0, -1), Vector2(1, -1), Vector2(1, 0), Vector2(1, 1), Vector2(0, 1), Vector2(-1, 1), Vector2(-1, 0)]
const ROTATE_HANDLE := 8
const ICONS := {
	"eye": ["M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z", "M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z"],
	"eyeOff": ["M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z", "M4 4l16 16"],
	"lock": ["M6 11h12v9H6z", "M8.5 11V8a3.5 3.5 0 0 1 7 0v3"],
	"unlock": ["M6 11h12v9H6z", "M8.5 11V8a3.5 3.5 0 0 1 6.8-1.2"],
	"undo": ["M9 6L4 11l5 5", "M4 11h10.5a5.5 5.5 0 0 1 0 11H11"],
	"redo": ["M15 6l5 5-5 5", "M20 11H9.5a5.5 5.5 0 0 0 0 11H13"],
	"info": ["M12 2.5a9.5 9.5 0 1 0 0 19a9.5 9.5 0 1 0 0-19z", "M12 11v6", "M12 7.2v.6"],
	"close": ["M6 6l12 12", "M18 6L6 18"],
	"up": ["M6 15l6-6 6 6"],
	"down": ["M6 9l6 6 6-6"],
	"flipH": ["M4 9h16", "M16 5l4 4-4 4", "M20 15H4", "M8 11l-4 4 4 4"],
	"flipV": ["M9 20V4", "M5 8l4-4 4 4", "M15 4v16", "M11 16l4 4 4-4"],
}

static var _icon_cache := {}

var _options: Dictionary = {}
var _fc: RefCounted
var _catalog: Dictionary = {}
var _state: Dictionary = {}
var _layers: Array = []
var _by_id: Dictionary = {}
var _selection: Array = []
var _guides: Array = []
var _saver: Callable
var _subject := ""
var _current_svg := ""
var _current_trace := ""
var _start_doc := ""
var _phone := false
var _tab := "start"
var _category := "all"
var _add_colour := ADD_COLOUR
var _words := ""
var _typeface := "cinzel"
var _multi := false
var _saving := false
var _closing := false
var _fonts_failed := false
var _view_dirty := true
var _view_scale := 0.0
var _texture: Texture2D
var _layers_key := ""
var _props_key := ""
var _ratio_key := ""
var _serial := 0
var _colour_gesture := ""
var _drag: Dictionary = {}
var _template_cache: Dictionary = {}
var _symbol_cache: Dictionary = {}
var _number_fields: Dictionary = {}

var _card: PanelContainer
var _canvas: Control
var _notice_bar: Control
var _notice_label: Label
var _confirm_bar: Control
var _body: Control
var _about: Control
var _ratio_pick: OptionButton
var _undo_button: Button
var _redo_button: Button
var _save_button: Button
var _tab_buttons: Dictionary = {}
var _panel_box: VBoxContainer
var _layers_box: VBoxContainer
var _props_box: VBoxContainer
var _file_dialog: FileDialog
var _file_replace := true
var _add_text_button: Button


func _init(options: Dictionary = {}) -> void:
	_options = options
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	mouse_filter = Control.MOUSE_FILTER_STOP


static func available() -> bool:
	return ClassDB.class_exists("FlagCraft")


static func mount(anchor: Node, creator: Control) -> void:
	var layer := CanvasLayer.new()
	layer.layer = 110
	layer.add_child(creator)
	anchor.get_tree().root.add_child(layer)
	anchor.tree_exiting.connect(Callable(creator, "_on_anchor_gone"), CONNECT_ONE_SHOT)


static func made_here(svg: String) -> bool:
	return svg.contains(CREATOR_MARK)


# The SVG inside a flag value, or "" when it is not an SVG data: URL. The type is read the way a
# browser reads it (server/flagSvg.js dataUrlParts): tabs and line breaks dropped anywhere, spaces
# at the ends, the type trimmed and lowercased, ";base64" with any spaces before it, so no
# spelling of image/svg+xml ("image/svg+xml ;base64", "data: image/svg+xml") passes as a picture.
static func svg_of_value(value: String) -> String:
	var text := value.replace("\t", "").replace("\n", "").replace("\r", "").strip_edges()
	if not text.to_lower().begins_with("data:"):
		return ""
	var comma := text.find(",")
	if comma < 0:
		return ""
	var kind := text.substr(5, comma - 5).strip_edges()
	var base64 := false
	var lower := kind.to_lower()
	if lower.ends_with("base64"):
		var stem := lower.substr(0, lower.length() - 6).rstrip(" ")
		if stem.ends_with(";"):
			base64 = true
			kind = kind.substr(0, stem.length() - 1)
	if kind.split(";")[0].strip_edges().to_lower() != "image/svg+xml":
		return ""
	var body := text.substr(comma + 1)
	if base64:
		return Marshalls.base64_to_utf8(body.replace(" ", ""))
	return body.uri_decode()


static func svg_of_file(path: String) -> String:
	if path.is_empty() or path.get_extension().to_lower() != "svg" or not FileAccess.file_exists(path):
		return ""
	return FileAccess.get_file_as_string(path)


# A picture of an SVG flag. The SVG is cleaned first by the flag creator's core (the same policy
# and rules as server/flagSvg.js, crates/flagcraft/src/sanitize.rs), so ThorVG never draws a file
# as it came: one that names its own parts in a doubling chain, or nests thousands deep, is
# refused there and draws nothing.
static func trace_of_svg(svg: String) -> String:
	if svg.is_empty() or not ClassDB.class_exists("FlagCraft"):
		return ""
	svg = str(ClassDB.class_call_static(&"FlagCraft", &"sanitize_svg", svg))
	if svg.is_empty():
		return ""
	var image := Image.new()
	if image.load_svg_from_string(svg, 1.0) != OK or image.is_empty():
		return ""
	var factor := FLAG_HEIGHT / float(maxi(1, image.get_height()))
	if absf(factor - 1.0) > 0.01:
		image = Image.new()
		if image.load_svg_from_string(svg, factor) != OK or image.is_empty():
			return ""
	return "data:image/png;base64," + Marshalls.raw_to_base64(image.save_png_to_buffer())


static func trace_of_bytes(bytes: PackedByteArray) -> String:
	if bytes.size() < 8:
		return ""
	var image := Image.new()
	var loaded := ERR_FILE_UNRECOGNIZED
	if bytes[0] == 0x89 and bytes[1] == 0x50:
		loaded = image.load_png_from_buffer(bytes)
	elif bytes[0] == 0xFF and bytes[1] == 0xD8:
		loaded = image.load_jpg_from_buffer(bytes)
	elif bytes[0] == 0x52 and bytes[1] == 0x49:
		loaded = image.load_webp_from_buffer(bytes)
	if loaded != OK or image.is_empty():
		return ""
	if image.get_height() > int(FLAG_HEIGHT):
		image.resize(maxi(1, roundi(image.get_width() * FLAG_HEIGHT / image.get_height())), int(FLAG_HEIGHT), Image.INTERPOLATE_LANCZOS)
	return "data:image/png;base64," + Marshalls.raw_to_base64(image.save_png_to_buffer())


static func trace_of_file(path: String) -> String:
	if path.is_empty() or not FileAccess.file_exists(path):
		return ""
	if path.get_extension().to_lower() == "svg":
		return trace_of_svg(FileAccess.get_file_as_string(path))
	return trace_of_bytes(FileAccess.get_file_as_bytes(path))


static func trace_of_value(value: String) -> String:
	var svg := svg_of_value(value)
	if not svg.is_empty():
		return trace_of_svg(svg)
	var text := value.strip_edges()
	var comma := text.find(",")
	if text.begins_with("data:image/") and comma > 0 and text.substr(0, comma).contains(";base64"):
		return trace_of_bytes(Marshalls.base64_to_raw(text.substr(comma + 1)))
	return ""


static func _icon(glyph: String, px: int, colour := TEXT) -> Texture2D:
	var key := "%s:%d:%s" % [glyph, px, colour.to_html()]
	if _icon_cache.has(key):
		return _icon_cache[key]
	var paths := ""
	for d in ICONS.get(glyph, []):
		paths += "<path d='%s'/>" % str(d)
	var svg := "<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='#%s' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>%s</svg>" % [colour.to_html(false), paths]
	var texture := UI.svg_texture(svg, float(px) / 24.0, colour.a)
	_icon_cache[key] = texture
	return texture


func _ready() -> void:
	_phone = UI.phone()
	var given: Variant = _options.get("saver", Callable())
	_saver = given if given is Callable else Callable()
	_subject = str(_options.get("subject", ""))
	_current_svg = str(_options.get("current_svg", ""))
	_current_trace = str(_options.get("current_trace", ""))
	_build()
	if not available():
		_show_body_message("The flag creator could not start.", DANGER_INK)
		return
	_fc = ClassDB.instantiate("FlagCraft")
	_catalog = _json(ClassDB.class_call_static(&"FlagCraft", &"catalog"))
	_load_fonts()
	_fc.new_flag(2, 3)
	var problem := ""
	var opening := str(_options.get("svg", ""))
	if not opening.is_empty() and not bool(_fc.open(opening)):
		problem = str(_fc.last_error())
	var start := _json(_fc.state())
	_start_doc = JSON.stringify((start.get("state", {}) as Dictionary).get("doc", {}))
	_build_body()
	_take(start.get("state", {}), "other")
	_show_tab(_tab)
	if not problem.is_empty():
		_show_notice(problem, "That SVG could not be opened:")


func _json(text: Variant) -> Dictionary:
	var parsed: Variant = JSON.parse_string(str(text))
	return parsed if parsed is Dictionary else {}


func _load_fonts() -> void:
	for family in _catalog.get("fonts", []):
		for face in (family as Dictionary).get("faces", []):
			var files: Array = (face as Dictionary).get("files", [])
			for index in range(files.size()):
				var path := UI.repo_path("public/flagcraft/fonts".path_join(str(files[index])))
				if not FileAccess.file_exists(path) or not bool(_fc.load_font(str((face as Dictionary).get("key", "")), index, FileAccess.get_file_as_bytes(path))):
					_fonts_failed = true


func _gesture(tag: String) -> String:
	_serial += 1
	return "%s-%d" % [tag, _serial]


func _selection_key() -> String:
	return ",".join(PackedStringArray(_selection))


func _run(cmd: Dictionary, source := "other") -> Dictionary:
	if _fc == null:
		return {}
	var reply := _json(_fc.apply(JSON.stringify(cmd)))
	if reply.is_empty():
		return {}
	if not bool(reply.get("ok", false)) and not ["undo", "redo"].has(str(cmd.get("cmd", ""))):
		_show_notice(str(reply.get("error", "")))
	var guides: Variant = reply.get("guides", [])
	_guides = guides if guides is Array else []
	_take(reply.get("state", {}), source)
	return reply


func _done() -> void:
	if _fc:
		_fc.apply(JSON.stringify({"cmd": "endGesture"}))


func _patch(patch: Dictionary, gesture := "", source := "panel") -> void:
	if _selection.is_empty():
		return
	var cmd := {"cmd": "set", "ids": _selection.duplicate(), "patch": patch}
	if not gesture.is_empty():
		cmd["gesture"] = "%s-%s" % [gesture, _selection_key()]
	_run(cmd, source)


func _take(state: Variant, source: String) -> void:
	if not (state is Dictionary) or (state as Dictionary).is_empty():
		return
	_state = state
	var doc: Dictionary = _state.get("doc", {})
	var layers: Variant = doc.get("layers", [])
	_layers = layers if layers is Array else []
	_by_id.clear()
	for item in _layers:
		_by_id[str((item as Dictionary).get("id", ""))] = item
	_selection = []
	for id in _state.get("selection", []):
		_selection.append(str(id))
	_view_dirty = true
	_refresh_header()
	var layers_key := _layers_signature()
	if layers_key != _layers_key:
		_layers_key = layers_key
		_render_layers()
	var props_key := _props_signature()
	if source == "other" or props_key != _props_key:
		_props_key = props_key
		_render_props()
	else:
		_sync_numbers()
	if _canvas:
		_canvas.queue_redraw()


func _dirty() -> bool:
	return not _state.is_empty() and JSON.stringify(_state.get("doc", {})) != _start_doc


func _ratio() -> Vector2i:
	var doc: Dictionary = _state.get("doc", {})
	var ratio: Dictionary = doc.get("ratio", {"h": 2, "w": 3})
	return Vector2i(int(ratio.get("h", 2)), int(ratio.get("w", 3)))


func _flag_size() -> Vector2:
	return Vector2(float(_state.get("width", FLAG_HEIGHT * 1.5)), float(_state.get("height", FLAG_HEIGHT)))


func _layers_signature() -> String:
	var parts := PackedStringArray()
	for item in _layers:
		var layer: Dictionary = item
		parts.append("%s|%s|%s|%s|%s|%s|%s|%s" % [layer.get("id", ""), layer.get("name", ""), layer.get("kind", ""), layer.get("text", ""), layer.get("symbol", ""), layer.get("hidden", false), layer.get("locked", false), _first_colour(layer.get("fill", "#ffffff"))])
	return "%s#%s#%s" % [";".join(parts), _selection_key(), _multi]


func _props_signature() -> String:
	var parts := PackedStringArray()
	for id in _selection:
		var layer: Dictionary = _by_id.get(id, {})
		parts.append("%s|%s|%s|%s|%s|%s|%s|%s" % [id, layer.get("kind", ""), layer.get("fill") is Dictionary, layer.has("stroke"), layer.get("font", ""), layer.get("italic", false), layer.get("weight", 0), layer.get("locked", false)])
	return ",".join(parts)


func _picked() -> Array:
	var picked: Array = []
	for id in _selection:
		if _by_id.has(id):
			picked.append(_by_id[id])
	return picked


func _single() -> Dictionary:
	if _selection.size() != 1:
		return {}
	var layer: Dictionary = _by_id.get(_selection[0], {})
	return {} if layer.is_empty() or bool(layer.get("locked", false)) else layer


static func _first_colour(fill: Variant) -> String:
	if fill is Dictionary:
		var stops: Array = (fill as Dictionary).get("stops", [])
		return str((stops[0] as Dictionary).get("color", "#ffffff")) if not stops.is_empty() else "#ffffff"
	return str(fill)


static func _second_colour(fill: Variant) -> String:
	if fill is Dictionary:
		var stops: Array = (fill as Dictionary).get("stops", [])
		return str((stops[stops.size() - 1] as Dictionary).get("color", "#ffffff")) if not stops.is_empty() else "#ffffff"
	return str(fill)


func _layer_label(layer: Dictionary) -> Array:
	if not str(layer.get("name", "")).is_empty():
		return [str(layer.get("name", "")), true]
	var kind := str(layer.get("kind", ""))
	if kind == "text" and not str(layer.get("text", "")).is_empty():
		return [str(layer.get("text", "")), true]
	if kind == "symbol" and SYMBOL_NAMES.has(str(layer.get("symbol", ""))):
		return [str(SYMBOL_NAMES[str(layer.get("symbol", ""))]), false]
	return [str(KIND_NAMES.get(kind, KIND_NAMES["path"])), false]


func _on_anchor_gone() -> void:
	_close(false)


func _request_close() -> void:
	if _dirty():
		_confirm_bar.visible = true
		return
	_close(false)


func _close(saved: bool) -> void:
	if _closing:
		return
	_closing = true
	set_process(false)
	finished.emit(saved)
	var holder := get_parent()
	if holder is CanvasLayer:
		holder.queue_free()
	else:
		queue_free()


func _clear(box: Container) -> void:
	if box == null or not is_instance_valid(box):
		return
	for child in box.get_children():
		if child is CanvasItem:
			(child as CanvasItem).visible = false
		child.queue_free()


func _fill(colour: Color) -> StyleBoxFlat:
	return UI.box(colour, Color(0, 0, 0, 0), 0, 0)


func _margin(child: Control, left: float, top: float, right: float, bottom: float) -> MarginContainer:
	var holder := MarginContainer.new()
	for entry in [["margin_left", left], ["margin_top", top], ["margin_right", right], ["margin_bottom", bottom]]:
		holder.add_theme_constant_override(entry[0], int(entry[1]))
	holder.add_child(child)
	return holder


func _row(gap := 6) -> HFlowContainer:
	var row := HFlowContainer.new()
	row.add_theme_constant_override("h_separation", gap)
	row.add_theme_constant_override("v_separation", gap)
	return row


func _styles(node: Button, bg: Color, border: Color, pad: Vector4, radius := 8) -> void:
	var style := UI.box(bg, border, radius, 1, pad)
	var hover := UI.box(bg.lightened(0.06) if bg.a > 0.0 else Color(1, 1, 1, 0.06), border if border.a > 0.0 else Color(0, 0, 0, 0), radius, 1, pad)
	for entry in [["normal", style], ["focus", style], ["disabled", style], ["hover", hover], ["pressed", hover], ["hover_pressed", hover]]:
		node.add_theme_stylebox_override(entry[0], entry[1])


func _ink(node: Button, colour: Color) -> void:
	for entry in ["font_color", "font_hover_color", "font_pressed_color", "font_focus_color", "font_hover_pressed_color"]:
		node.add_theme_color_override(entry, colour)
	node.add_theme_color_override("font_disabled_color", Color(colour, colour.a * 0.5))


func _button(text: String, is_chosen := false, pad := Vector4(10, 7, 10, 7), px := 12) -> Button:
	var node := Button.new()
	node.text = text
	node.focus_mode = Control.FOCUS_NONE
	node.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	node.add_theme_font_override("font", UI.font(600))
	node.add_theme_font_size_override("font_size", px)
	_choose(node, is_chosen, pad)
	UI.tap_size(node)
	return node


func _choose(node: Button, is_chosen: bool, pad := Vector4(10, 7, 10, 7)) -> void:
	_styles(node, SELECTED if is_chosen else RAISED, LINE_STRONG if is_chosen else LINE, pad)
	_ink(node, CHOSEN_INK if is_chosen else TEXT)


func _icon_button(glyph: String, tip: String, bare := false, px := 16) -> Button:
	var node := Button.new()
	node.icon = _icon(glyph, px)
	node.tooltip_text = tip
	node.focus_mode = Control.FOCUS_NONE
	node.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	node.custom_minimum_size.x = 32
	node.icon_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_styles(node, Color(0, 0, 0, 0) if bare else RAISED, Color(0, 0, 0, 0) if bare else LINE, Vector4(6, 6, 6, 6))
	UI.tap_size(node)
	return node


func _label(text: String, px := 12, colour := MUTED, weight := 400) -> Label:
	return UI.label(text, px, colour, weight)


func _own(node: Control) -> Control:
	node.auto_translate_mode = Node.AUTO_TRANSLATE_MODE_DISABLED
	return node


func _section(bottom_line := true) -> VBoxContainer:
	var holder := PanelContainer.new()
	var style := StyleBoxFlat.new()
	style.bg_color = Color(0, 0, 0, 0)
	style.border_color = LINE
	style.border_width_bottom = 1 if bottom_line else 0
	style.content_margin_left = 13
	style.content_margin_right = 13
	style.content_margin_top = 11
	style.content_margin_bottom = 11
	holder.add_theme_stylebox_override("panel", style)
	var box := VBoxContainer.new()
	box.add_theme_constant_override("separation", 7)
	holder.add_child(box)
	_props_box.add_child(holder)
	return box


func _section_title(text: String) -> Label:
	var node := UI.label(text, 10, MUTED, 800, "Arial", 1)
	node.uppercase = true
	return node


func _field() -> LineEdit:
	var node := LineEdit.new()
	node.add_theme_font_override("font", UI.font(400))
	node.add_theme_font_size_override("font_size", 12)
	node.add_theme_color_override("font_color", TEXT)
	node.add_theme_color_override("font_placeholder_color", FAINT)
	node.add_theme_color_override("caret_color", TEXT)
	node.add_theme_stylebox_override("normal", UI.box(BG, LINE, 7, 1, Vector4(8, 6, 8, 6)))
	node.add_theme_stylebox_override("focus", UI.box(BG, LINE_STRONG, 7, 1, Vector4(8, 6, 8, 6)))
	node.add_theme_stylebox_override("read_only", UI.box(BG, LINE, 7, 1, Vector4(8, 6, 8, 6)))
	UI.tap_size(node)
	return node


func _select(items: Array, chosen_index: int) -> OptionButton:
	var node := OptionButton.new()
	node.focus_mode = Control.FOCUS_NONE
	node.fit_to_longest_item = false
	node.add_theme_font_override("font", UI.font(400))
	node.add_theme_font_size_override("font_size", 12)
	_styles(node, BG, LINE, Vector4(8, 5, 8, 5), 7)
	_ink(node, TEXT)
	for item in items:
		node.add_item(str(item))
	if chosen_index >= 0 and chosen_index < items.size():
		node.select(chosen_index)
	_own(node)
	UI.tap_size(node)
	return node


func _colour_input(colour: String, tip: String, setter: Callable, gesture_tag := "") -> ColorPickerButton:
	var node := ColorPickerButton.new()
	node.color = Color(colour) if Color.html_is_valid(colour) else Color.WHITE
	node.edit_alpha = false
	node.focus_mode = Control.FOCUS_NONE
	node.tooltip_text = tip
	node.custom_minimum_size = Vector2(34, 26)
	node.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	var style := UI.box(Color(0, 0, 0, 0), LINE, 5, 1, Vector4(3, 3, 3, 3))
	for entry in ["normal", "focus", "hover", "pressed", "hover_pressed", "disabled"]:
		node.add_theme_stylebox_override(entry, style)
	node.pressed.connect(_on_colour_opened.bind(gesture_tag))
	node.color_changed.connect(func(picked: Color) -> void: setter.call("#" + picked.to_html(false), _colour_gesture))
	node.popup_closed.connect(_on_colour_closed)
	UI.tap_size(node)
	return node


func _on_colour_opened(tag: String) -> void:
	_colour_gesture = tag if not tag.is_empty() else _gesture("colour")


func _on_colour_closed() -> void:
	_colour_gesture = ""
	_done()
	_props_key = ""
	_layers_key = ""
	_render_props.call_deferred()
	_render_layers.call_deferred()
	if ["symbols", "shapes", "text"].has(_tab):
		_render_panel.call_deferred()


func _build() -> void:
	var dim := ColorRect.new()
	dim.color = BACKDROP
	dim.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	dim.mouse_filter = Control.MOUSE_FILTER_STOP
	add_child(dim)
	_card = PanelContainer.new()
	_card.add_theme_stylebox_override("panel", UI.box(UiTheme.pick("grey_bg", BG), LINE if not _phone else Color(0, 0, 0, 0), 0 if _phone else 14, 1))
	_card.clip_contents = true
	_card.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var inset := UI.safe_insets()
	var edge := 0.0 if _phone else 10.0
	_card.offset_left = edge + inset.x
	_card.offset_top = edge + inset.y
	_card.offset_right = -edge - inset.z
	_card.offset_bottom = -edge - inset.w
	add_child(_card)
	var column := VBoxContainer.new()
	column.add_theme_constant_override("separation", 0)
	_card.add_child(column)
	column.add_child(_header())
	column.add_child(_build_notice())
	column.add_child(_build_confirm())
	_body = VBoxContainer.new()
	_body.size_flags_vertical = Control.SIZE_EXPAND_FILL
	column.add_child(_body)
	_file_dialog = FileDialog.new()
	_file_dialog.file_mode = FileDialog.FILE_MODE_OPEN_FILE
	_file_dialog.access = FileDialog.ACCESS_FILESYSTEM
	_file_dialog.use_native_dialog = true
	_file_dialog.filters = PackedStringArray(["*.svg"])
	_file_dialog.file_selected.connect(_on_svg_file)
	add_child(_file_dialog)


func _header() -> Control:
	var bar := PanelContainer.new()
	var style := StyleBoxFlat.new()
	style.bg_color = UiTheme.pick("header", HEADER)
	style.border_color = LINE
	style.border_width_bottom = 1
	style.content_margin_left = 9 if _phone else 13
	style.content_margin_right = 9 if _phone else 13
	style.content_margin_top = 7 if _phone else 10
	style.content_margin_bottom = 7 if _phone else 10
	bar.add_theme_stylebox_override("panel", style)
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 8)
	bar.add_child(row)
	if _phone:
		var shut := _icon_button("close", "Cancel", true)
		shut.pressed.connect(_request_close)
		row.add_child(shut)
	var titles := VBoxContainer.new()
	titles.add_theme_constant_override("separation", 0)
	titles.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	if _phone:
		titles.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var title := UI.label("Design a flag", 15 if _phone else 16, TEXT, 800)
	title.clip_text = _phone
	title.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	titles.add_child(title)
	if not _subject.is_empty() and not _phone:
		var subject := _label(_subject, 11, MUTED)
		subject.clip_text = true
		subject.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		subject.custom_minimum_size.x = 1
		titles.add_child(_own(subject))
	row.add_child(titles)
	if not _phone:
		var gap := Control.new()
		gap.custom_minimum_size.x = 6
		row.add_child(gap)
		row.add_child(_ratio_row())
	_undo_button = _icon_button("undo", "Undo")
	_undo_button.pressed.connect(_run.bind({"cmd": "undo"}, "other"))
	row.add_child(_undo_button)
	_redo_button = _icon_button("redo", "Redo")
	_redo_button.pressed.connect(_run.bind({"cmd": "redo"}, "other"))
	row.add_child(_redo_button)
	if not _phone:
		var space := Control.new()
		space.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(space)
		var about := _icon_button("info", "About the flag creator", true)
		about.pressed.connect(_open_about)
		row.add_child(about)
		var cancel := _button("Cancel")
		cancel.pressed.connect(_request_close)
		row.add_child(cancel)
	_save_button = Button.new()
	_save_button.text = "Save flag"
	_save_button.focus_mode = Control.FOCUS_NONE
	_save_button.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	_save_button.add_theme_font_override("font", UI.font(800))
	_save_button.add_theme_font_size_override("font_size", 12)
	var accent := UiTheme.accented(UI.ACCENT)
	var normal := UI.box(accent, accent, 8, 1, Vector4(10, 7, 10, 7))
	var hover := UI.box(accent.lightened(0.08), accent.lightened(0.08), 8, 1, Vector4(10, 7, 10, 7))
	var waiting := UI.box(Color(accent, 0.6), Color(accent, 0.6), 8, 1, Vector4(10, 7, 10, 7))
	for entry in [["normal", normal], ["focus", normal], ["disabled", waiting], ["hover", hover], ["pressed", hover], ["hover_pressed", hover]]:
		_save_button.add_theme_stylebox_override(entry[0], entry[1])
	for entry in ["font_color", "font_hover_color", "font_pressed_color", "font_focus_color", "font_hover_pressed_color", "font_disabled_color"]:
		_save_button.add_theme_color_override(entry, SAVE_INK)
	_save_button.pressed.connect(_save)
	UI.tap_size(_save_button)
	row.add_child(_save_button)
	return bar


func _ratio_row() -> Control:
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 6)
	var label := _label("Flag shape", 12, MUTED)
	label.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	row.add_child(label)
	_ratio_pick = _select([], -1)
	_ratio_pick.custom_minimum_size.x = 72
	_ratio_pick.item_selected.connect(_on_ratio_picked)
	row.add_child(_ratio_pick)
	_ratio_key = ""
	return row


func _ratio_choices() -> Array:
	var choices: Array = []
	for item in _catalog.get("ratios", []):
		var pair: Array = item
		choices.append(Vector2i(int(pair[0]), int(pair[1])))
	var now := _ratio()
	if not choices.has(now):
		choices.append(now)
	return choices


func _refresh_header() -> void:
	if _undo_button and is_instance_valid(_undo_button):
		_undo_button.disabled = not bool(_state.get("canUndo", false))
		_undo_button.modulate.a = 1.0 if not _undo_button.disabled else 0.4
	if _redo_button and is_instance_valid(_redo_button):
		_redo_button.disabled = not bool(_state.get("canRedo", false))
		_redo_button.modulate.a = 1.0 if not _redo_button.disabled else 0.4
	var now := _ratio()
	var key := "%d:%d" % [now.x, now.y]
	if _ratio_pick and is_instance_valid(_ratio_pick) and key != _ratio_key:
		_ratio_pick.clear()
		var choices := _ratio_choices()
		for index in range(choices.size()):
			var pair: Vector2i = choices[index]
			_ratio_pick.add_item("%d:%d" % [pair.x, pair.y])
			if pair == now:
				_ratio_pick.select(index)
	if key != _ratio_key:
		var changed := not _ratio_key.is_empty()
		_ratio_key = key
		if changed and _tab == "start":
			_render_panel.call_deferred()


func _on_ratio_picked(index: int) -> void:
	var choices := _ratio_choices()
	if index >= 0 and index < choices.size():
		var pair: Vector2i = choices[index]
		_run({"cmd": "ratio", "h": pair.x, "w": pair.y}, "other")


func _build_notice() -> Control:
	var bar := PanelContainer.new()
	var style := StyleBoxFlat.new()
	style.bg_color = NOTICE_BG
	style.border_color = DANGER_LINE
	style.border_width_bottom = 1
	style.content_margin_left = 13
	style.content_margin_right = 8
	style.content_margin_top = 5
	style.content_margin_bottom = 5
	bar.add_theme_stylebox_override("panel", style)
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 8)
	_notice_label = _label("", 12, DANGER_INK)
	_notice_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_notice_label.custom_minimum_size.x = 1
	_notice_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_notice_label.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	row.add_child(_own(_notice_label))
	var shut := Button.new()
	shut.icon = _icon("close", 14, DANGER_INK)
	shut.tooltip_text = "Close"
	shut.flat = true
	shut.focus_mode = Control.FOCUS_NONE
	shut.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	shut.pressed.connect(_hide_notice)
	row.add_child(shut)
	bar.add_child(row)
	bar.visible = false
	_notice_bar = bar
	return bar


func _build_confirm() -> Control:
	var bar := PanelContainer.new()
	var style := StyleBoxFlat.new()
	style.bg_color = SURFACE
	style.border_color = LINE
	style.border_width_bottom = 1
	style.content_margin_left = 13
	style.content_margin_right = 13
	style.content_margin_top = 8
	style.content_margin_bottom = 8
	bar.add_theme_stylebox_override("panel", style)
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 8)
	var question := _label("Discard this design?", 13, TEXT, 700)
	question.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	question.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	row.add_child(question)
	var keep := _button("Keep editing")
	keep.pressed.connect(func() -> void: _confirm_bar.visible = false)
	row.add_child(keep)
	var discard := _button("Discard")
	_styles(discard, RAISED, DANGER_LINE, Vector4(10, 7, 10, 7))
	_ink(discard, DANGER_INK)
	discard.pressed.connect(_close.bind(false))
	row.add_child(discard)
	bar.add_child(row)
	bar.visible = false
	_confirm_bar = bar
	return bar


func _show_notice(text: String, prefix := "") -> void:
	if _notice_bar == null or text.strip_edges().is_empty():
		return
	_notice_label.text = (I18n.now(prefix) + " " + text) if not prefix.is_empty() else text
	_notice_bar.visible = true


func _hide_notice() -> void:
	if _notice_bar:
		_notice_bar.visible = false


func _show_body_message(text: String, colour: Color) -> void:
	_clear(_body)
	var centre := CenterContainer.new()
	centre.size_flags_vertical = Control.SIZE_EXPAND_FILL
	centre.add_child(_label(text, 13, colour))
	_body.add_child(centre)


func _build_body() -> void:
	_clear(_body)
	_canvas = Control.new()
	_canvas.clip_contents = true
	_canvas.focus_mode = Control.FOCUS_NONE
	_canvas.mouse_filter = Control.MOUSE_FILTER_STOP
	_canvas.tooltip_text = ""
	_canvas.draw.connect(_draw_canvas)
	_canvas.gui_input.connect(_on_canvas_input)
	_canvas.resized.connect(_on_canvas_resized)
	var strip := _tab_strip()
	if _phone:
		var column := VBoxContainer.new()
		column.add_theme_constant_override("separation", 0)
		column.size_flags_vertical = Control.SIZE_EXPAND_FILL
		_canvas.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		_canvas.custom_minimum_size.y = maxf(170.0, roundf(get_viewport_rect().size.y * 0.38))
		column.add_child(_canvas)
		column.add_child(strip)
		var scroll := _scroll(_panel())
		scroll.add_theme_stylebox_override("panel", _fill(UiTheme.pick("grey_surface", SURFACE)))
		scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
		column.add_child(scroll)
		_body.add_child(column)
		return
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 0)
	row.size_flags_vertical = Control.SIZE_EXPAND_FILL
	var left := PanelContainer.new()
	left.add_theme_stylebox_override("panel", _side_style(false))
	left.custom_minimum_size.x = LEFT_WIDTH
	var left_column := VBoxContainer.new()
	left_column.add_theme_constant_override("separation", 0)
	left_column.add_child(strip)
	var left_scroll := _scroll(_panel())
	left_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	left_column.add_child(left_scroll)
	left.add_child(left_column)
	row.add_child(left)
	_canvas.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_canvas.size_flags_vertical = Control.SIZE_EXPAND_FILL
	row.add_child(_canvas)
	var right := PanelContainer.new()
	right.add_theme_stylebox_override("panel", _side_style(true))
	right.custom_minimum_size.x = RIGHT_WIDTH
	var right_column := VBoxContainer.new()
	right_column.add_theme_constant_override("separation", 0)
	right_column.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_layers_box = VBoxContainer.new()
	_layers_box.add_theme_constant_override("separation", 0)
	right_column.add_child(_layers_box)
	_props_box = VBoxContainer.new()
	_props_box.add_theme_constant_override("separation", 0)
	right_column.add_child(_props_box)
	right.add_child(_scroll(right_column))
	row.add_child(right)
	_body.add_child(row)


func _side_style(left_edge: bool) -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = UiTheme.pick("grey_surface", SURFACE)
	style.border_color = LINE
	style.border_width_left = 1 if left_edge else 0
	style.border_width_right = 0 if left_edge else 1
	return style


func _scroll(child: Control) -> ScrollContainer:
	var scroll := ScrollContainer.new()
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	child.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(child)
	return scroll


func _panel() -> VBoxContainer:
	_panel_box = VBoxContainer.new()
	_panel_box.add_theme_constant_override("separation", 0)
	return _panel_box


func _tab_strip() -> Control:
	var bar := PanelContainer.new()
	var style := StyleBoxFlat.new()
	style.bg_color = Color(0, 0, 0, 0)
	style.border_color = LINE
	style.border_width_bottom = 1
	style.content_margin_left = 10
	style.content_margin_right = 10
	style.content_margin_top = 8
	style.content_margin_bottom = 8
	bar.add_theme_stylebox_override("panel", style)
	var tabs: Container = HBoxContainer.new() if _phone else HFlowContainer.new()
	tabs.add_theme_constant_override("separation", 4)
	tabs.add_theme_constant_override("h_separation", 4)
	tabs.add_theme_constant_override("v_separation", 4)
	_tab_buttons.clear()
	for entry in (PHONE_TABS if _phone else DESKTOP_TABS):
		var id := str(entry[0])
		var node := _button(str(entry[1]), false, Vector4(10, 6, 10, 6))
		node.pressed.connect(_show_tab.bind(id))
		_tab_buttons[id] = node
		tabs.add_child(node)
	if _phone:
		var scroll := ScrollContainer.new()
		scroll.vertical_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
		scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_SHOW_NEVER
		scroll.add_child(tabs)
		bar.add_child(scroll)
	else:
		bar.add_child(tabs)
	return bar


func _show_tab(id: String) -> void:
	_tab = id
	for key in _tab_buttons:
		var node: Button = _tab_buttons[key]
		if not is_instance_valid(node):
			continue
		if key == id:
			_choose(node, true, Vector4(10, 6, 10, 6))
		else:
			_styles(node, Color(0, 0, 0, 0), Color(0, 0, 0, 0), Vector4(10, 6, 10, 6))
			_ink(node, TEXT)
	_render_panel()


func _render_panel() -> void:
	if _panel_box == null or not is_instance_valid(_panel_box) or _fc == null:
		return
	if _phone:
		_layers_box = null
		_props_box = null
	_clear(_panel_box)
	match _tab:
		"start":
			_start_panel()
		"symbols":
			_symbols_panel()
		"shapes":
			_shapes_panel()
		"text":
			_text_panel()
		"import":
			_import_panel()
		"layers":
			_layers_box = VBoxContainer.new()
			_layers_box.add_theme_constant_override("separation", 0)
			_panel_box.add_child(_layers_box)
			_layers_key = ""
			_render_layers()
		"edit":
			_props_box = VBoxContainer.new()
			_props_box.add_theme_constant_override("separation", 0)
			_panel_box.add_child(_props_box)
			_props_key = ""
			_render_props()


func _panel_section(gap := 8) -> VBoxContainer:
	var holder := PanelContainer.new()
	var style := StyleBoxFlat.new()
	style.bg_color = Color(0, 0, 0, 0)
	style.border_color = LINE
	style.border_width_bottom = 1
	style.content_margin_left = 13
	style.content_margin_right = 13
	style.content_margin_top = 11
	style.content_margin_bottom = 11
	holder.add_theme_stylebox_override("panel", style)
	var box := VBoxContainer.new()
	box.add_theme_constant_override("separation", gap)
	holder.add_child(box)
	_panel_box.add_child(holder)
	return box


func _panel_width() -> float:
	if _phone:
		return maxf(200.0, get_viewport_rect().size.x - 26.0)
	return LEFT_WIDTH - 27.0


func _grid_for(least: float, gap: float) -> GridContainer:
	var grid := GridContainer.new()
	grid.columns = maxi(1, int(floor((_panel_width() + gap) / (least + gap))))
	grid.add_theme_constant_override("h_separation", int(gap))
	grid.add_theme_constant_override("v_separation", int(gap))
	grid.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	return grid


func _cell_width(grid: GridContainer, gap: float) -> float:
	return (_panel_width() - gap * float(grid.columns - 1)) / float(grid.columns)


func _colour_pick(box: VBoxContainer) -> void:
	var row := _row(4)
	for item in _catalog.get("palette", []):
		var hex := str(item)
		var swatch := Button.new()
		swatch.focus_mode = Control.FOCUS_NONE
		swatch.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
		swatch.custom_minimum_size = Vector2(22, 22) if not _phone else Vector2(30, 30)
		swatch.tooltip_text = hex
		var picked := hex.to_lower() == _add_colour.to_lower()
		var style := UI.box(Color(hex), UiTheme.accented(UI.ACCENT) if picked else Color(1, 1, 1, 0.22), 5, 2 if picked else 1)
		for entry in ["normal", "focus", "hover", "pressed", "hover_pressed", "disabled"]:
			swatch.add_theme_stylebox_override(entry, style)
		swatch.pressed.connect(_pick_add_colour.bind(hex))
		row.add_child(_own(swatch))
	row.add_child(_colour_input(_add_colour, "Custom colour", func(hex: String, _gesture_id: String) -> void: _add_colour = hex))
	box.add_child(row)
	var gap := Control.new()
	gap.custom_minimum_size.y = 2
	box.add_child(gap)


func _pick_add_colour(hex: String) -> void:
	_add_colour = hex
	_render_panel()


func _start_panel() -> void:
	var box := _panel_section()
	if _phone:
		box.add_child(_ratio_row())
		_refresh_header()
	var grid := _grid_for(115.0, 8.0)
	var width := _cell_width(grid, 8.0)
	for item in _catalog.get("templates", []):
		grid.add_child(_template_cell(str((item as Dictionary).get("id", "")), width))
	box.add_child(grid)


func _template_texture(id: String, height: float) -> Texture2D:
	var now := _ratio()
	var key := "%s:%d:%d:%d" % [id, now.x, now.y, roundi(height)]
	if _template_cache.has(key):
		return _template_cache[key]
	var svg := str(ClassDB.class_call_static(&"FlagCraft", &"template_preview", id, now.x, now.y))
	var texture: Texture2D = DPITexture.create_from_string(svg, height / FLAG_HEIGHT) if not svg.is_empty() else null
	_template_cache[key] = texture
	return texture


func _template_cell(id: String, width: float) -> Control:
	var cell := Button.new()
	cell.focus_mode = Control.FOCUS_NONE
	cell.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	cell.custom_minimum_size.x = width
	_styles(cell, RAISED, LINE, Vector4(0, 0, 0, 0))
	var stack := VBoxContainer.new()
	stack.add_theme_constant_override("separation", 5)
	stack.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var now := _ratio()
	var picture_width := width - 12.0
	var picture_height := floorf(picture_width * float(now.x) / float(now.y))
	var frame := Panel.new()
	frame.custom_minimum_size = Vector2(picture_width, picture_height)
	frame.add_theme_stylebox_override("panel", UI.box(Color.BLACK, Color(1, 1, 1, 0.16), 4, 1))
	frame.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var picture := TextureRect.new()
	picture.texture = _template_texture(id, picture_height)
	picture.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	picture.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	picture.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	picture.mouse_filter = Control.MOUSE_FILTER_IGNORE
	frame.add_child(picture)
	stack.add_child(frame)
	var label := _label(str(TEMPLATE_NAMES.get(id, id)), 11, TEXT, 600)
	label.clip_text = true
	label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	label.custom_minimum_size.x = 1
	stack.add_child(label)
	var pad := _margin(stack, 6, 6, 6, 6)
	pad.mouse_filter = Control.MOUSE_FILTER_IGNORE
	pad.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	cell.add_child(pad)
	cell.custom_minimum_size.y = picture_height + 12.0 + 5.0 + 18.0
	cell.pressed.connect(_run.bind({"cmd": "template", "id": id}, "other"))
	return cell


func _symbol_texture(id: String, d: String, px: int, colour: String) -> Texture2D:
	var key := "%s:%d:%s" % [id, px, colour]
	if _symbol_cache.has(key):
		return _symbol_cache[key]
	var svg := "<svg xmlns='http://www.w3.org/2000/svg' width='100' height='100' viewBox='0 0 100 100'><path d='%s' fill='%s'/></svg>" % [d, colour]
	var texture: Texture2D = DPITexture.create_from_string(svg, float(px) / 100.0)
	_symbol_cache[key] = texture
	return texture


func _symbols_panel() -> void:
	var box := _panel_section()
	_colour_pick(box)
	var chips := _row(5)
	for entry in SYMBOL_CATEGORIES:
		var id := str(entry[0])
		var chip := _button(str(entry[1]), _category == id, Vector4(9, 4, 9, 4), 11)
		chip.pressed.connect(_pick_category.bind(id))
		chips.add_child(chip)
	box.add_child(chips)
	var grid := _grid_for(58.0, 6.0)
	var side := _cell_width(grid, 6.0)
	for item in _catalog.get("symbols", []):
		var symbol: Dictionary = item
		if _category != "all" and str(symbol.get("category", "")) != _category:
			continue
		var id := str(symbol.get("id", ""))
		var cell := Button.new()
		cell.focus_mode = Control.FOCUS_NONE
		cell.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
		cell.tooltip_text = str(SYMBOL_NAMES.get(id, id))
		cell.custom_minimum_size = Vector2(side, side)
		cell.icon = _symbol_texture(id, str(symbol.get("d", "")), roundi(side - 14.0), _add_colour)
		cell.icon_alignment = HORIZONTAL_ALIGNMENT_CENTER
		_styles(cell, RAISED, LINE, Vector4(6, 6, 6, 6))
		cell.pressed.connect(func() -> void: _run({"cmd": "add", "kind": "symbol", "symbol": id, "fill": _add_colour}, "other"))
		grid.add_child(cell)
	box.add_child(grid)


func _pick_category(id: String) -> void:
	_category = id
	_render_panel()


func _shapes_panel() -> void:
	var box := _panel_section()
	_colour_pick(box)
	var grid := GridContainer.new()
	grid.columns = 2
	grid.add_theme_constant_override("h_separation", 6)
	grid.add_theme_constant_override("v_separation", 6)
	for entry in SHAPES:
		var kind := str(entry[0])
		var node := _button(str(entry[1]))
		node.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		node.pressed.connect(func() -> void: _run({"cmd": "add", "kind": kind, "fill": _add_colour}, "other"))
		grid.add_child(node)
	box.add_child(grid)


func _font_ids() -> Array:
	var ids: Array = []
	for family in _catalog.get("fonts", []):
		ids.append(str((family as Dictionary).get("id", "")))
	return ids


func _font_labels() -> Array:
	var labels: Array = []
	for family in _catalog.get("fonts", []):
		labels.append(str((family as Dictionary).get("label", "")))
	return labels


func _family(id: String) -> Dictionary:
	for family in _catalog.get("fonts", []):
		if str((family as Dictionary).get("id", "")) == id:
			return family
	return {}


func _text_panel() -> void:
	var box := _panel_section(9)
	_colour_pick(box)
	var words := _field()
	words.placeholder_text = "Your text"
	words.max_length = 120
	words.text = _words
	words.text_changed.connect(_on_words_typed)
	words.text_submitted.connect(_add_text.unbind(1))
	box.add_child(_own(words))
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 6)
	var label := _label("Typeface", 12, MUTED)
	label.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	row.add_child(label)
	var ids := _font_ids()
	var pick := _select(_font_labels(), ids.find(_typeface))
	pick.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	pick.item_selected.connect(_on_typeface_picked)
	row.add_child(pick)
	box.add_child(row)
	_add_text_button = _button("Add text")
	_add_text_button.disabled = _words.strip_edges().is_empty()
	_add_text_button.pressed.connect(_add_text)
	box.add_child(_add_text_button)


func _on_typeface_picked(index: int) -> void:
	var ids := _font_ids()
	if index >= 0 and index < ids.size():
		_typeface = str(ids[index])


func _on_words_typed(value: String) -> void:
	_words = value
	if _add_text_button and is_instance_valid(_add_text_button):
		_add_text_button.disabled = value.strip_edges().is_empty()


func _add_text() -> void:
	if _words.strip_edges().is_empty():
		return
	if _fonts_failed:
		_show_notice("The typefaces could not be loaded.")
		return
	var reply := _run({"cmd": "add", "kind": "text", "text": _words, "font": _typeface, "fill": _add_colour}, "other")
	if bool(reply.get("ok", false)):
		_words = ""
		_render_panel.call_deferred()


func _import_panel() -> void:
	var box := _panel_section(7)
	var open := _button("Open an SVG file")
	open.pressed.connect(_open_svg_dialog.bind(true))
	box.add_child(open)
	var place := _button("Place an SVG on the flag")
	place.pressed.connect(_open_svg_dialog.bind(false))
	box.add_child(place)
	if not _current_trace.is_empty():
		var trace := _button("Trace the current flag")
		trace.pressed.connect(_run.bind({"cmd": "trace", "href": _current_trace}, "other"))
		box.add_child(trace)
	if not _current_svg.is_empty():
		var edit := _button("Edit the current flag")
		edit.pressed.connect(_import_svg.bind(_current_svg, true))
		box.add_child(edit)
	if _phone:
		var about := _button("About the flag creator")
		about.pressed.connect(_open_about)
		box.add_child(about)


func _open_svg_dialog(replace: bool) -> void:
	_file_replace = replace
	_file_dialog.popup_centered_ratio(0.6)


func _on_svg_file(path: String) -> void:
	var text := FileAccess.get_file_as_string(path)
	if text.is_empty():
		_show_notice(error_string(FileAccess.get_open_error()), "That SVG could not be opened:")
		return
	_import_svg(text, _file_replace)


func _import_svg(svg: String, replace: bool) -> void:
	if _fc == null:
		return
	var reply := _json(_fc.apply(JSON.stringify({"cmd": "import", "svg": svg, "replace": replace})))
	if reply.is_empty():
		return
	_take(reply.get("state", {}), "other")
	if not bool(reply.get("ok", false)):
		_show_notice(str(reply.get("error", "")), "That SVG could not be opened:")


func _render_layers() -> void:
	if _layers_box == null or not is_instance_valid(_layers_box) or _fc == null:
		return
	_clear(_layers_box)
	var holder := PanelContainer.new()
	var style := StyleBoxFlat.new()
	style.bg_color = Color(0, 0, 0, 0)
	style.border_color = LINE
	style.border_width_bottom = 1
	style.content_margin_left = 13
	style.content_margin_right = 13
	style.content_margin_top = 11
	style.content_margin_bottom = 11
	holder.add_theme_stylebox_override("panel", style)
	var box := VBoxContainer.new()
	box.add_theme_constant_override("separation", 3)
	holder.add_child(box)
	var top := HBoxContainer.new()
	var title := _section_title("Layers")
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	title.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	top.add_child(title)
	var several := _button("Select several", _multi, Vector4(8, 4, 8, 4), 11)
	several.pressed.connect(_toggle_multi)
	top.add_child(several)
	box.add_child(top)
	var gap := Control.new()
	gap.custom_minimum_size.y = 4
	box.add_child(gap)
	for index in range(_layers.size() - 1, -1, -1):
		box.add_child(_layer_row(_layers[index], index))
	_layers_box.add_child(holder)


func _toggle_multi() -> void:
	_multi = not _multi
	_layers_key = ""
	_take(_state, "panel")


func _layer_row(layer: Dictionary, index: int) -> Control:
	var id := str(layer.get("id", ""))
	var picked := _selection.has(id)
	var hidden := bool(layer.get("hidden", false))
	var locked := bool(layer.get("locked", false))
	var row := PanelContainer.new()
	row.add_theme_stylebox_override("panel", UI.box(SELECTED if picked else Color(0, 0, 0, 0), LINE_STRONG if picked else Color(0, 0, 0, 0), 7, 1, Vector4(2, 1, 2, 1)))
	var line := HBoxContainer.new()
	line.add_theme_constant_override("separation", 3)
	var eye := _icon_button("eyeOff" if hidden else "eye", "Show" if hidden else "Hide", true, 14)
	eye.modulate.a = 0.45 if hidden else 0.9
	eye.pressed.connect(_run.bind({"cmd": "set", "ids": [id], "patch": {"hidden": not hidden}}, "other"))
	line.add_child(eye)
	var lock := _icon_button("lock" if locked else "unlock", "Unlock" if locked else "Lock", true, 14)
	lock.modulate.a = 0.95 if locked else 0.35
	lock.pressed.connect(_run.bind({"cmd": "set", "ids": [id], "patch": {"locked": not locked}}, "other"))
	line.add_child(lock)
	var chip := Panel.new()
	chip.custom_minimum_size = Vector2(14, 14)
	chip.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	var plain := ["artwork", "image"].has(str(layer.get("kind", "")))
	chip.add_theme_stylebox_override("panel", UI.box(FAINT if plain else Color(_first_colour(layer.get("fill", "#ffffff"))), Color(1, 1, 1, 0.25), 3, 1))
	chip.mouse_filter = Control.MOUSE_FILTER_IGNORE
	line.add_child(chip)
	var naming := _layer_label(layer)
	var name_button := Button.new()
	name_button.text = str(naming[0])
	name_button.flat = true
	name_button.alignment = HORIZONTAL_ALIGNMENT_LEFT
	name_button.clip_text = true
	name_button.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	name_button.custom_minimum_size.x = 1
	name_button.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	name_button.focus_mode = Control.FOCUS_NONE
	name_button.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	name_button.add_theme_font_override("font", UI.font(700 if picked else 500))
	name_button.add_theme_font_size_override("font_size", 12)
	_styles(name_button, Color(0, 0, 0, 0), Color(0, 0, 0, 0), Vector4(5, 6, 5, 6))
	_ink(name_button, FAINT if hidden else TEXT)
	if bool(naming[1]):
		_own(name_button)
	name_button.gui_input.connect(_on_layer_click.bind(id))
	line.add_child(name_button)
	var up := _icon_button("up", "Move up", true, 14)
	up.disabled = index >= _layers.size() - 1
	up.modulate.a = 0.25 if up.disabled else 0.8
	up.pressed.connect(_run.bind({"cmd": "reorder", "id": id, "index": index + 1}, "other"))
	line.add_child(up)
	var down := _icon_button("down", "Move down", true, 14)
	down.disabled = index <= 0
	down.modulate.a = 0.25 if down.disabled else 0.8
	down.pressed.connect(_run.bind({"cmd": "reorder", "id": id, "index": maxi(0, index - 1)}, "other"))
	line.add_child(down)
	row.add_child(line)
	return row


func _on_layer_click(event: InputEvent, id: String) -> void:
	if not (event is InputEventMouseButton):
		return
	var click := event as InputEventMouseButton
	if click.button_index != MOUSE_BUTTON_LEFT or not click.pressed:
		return
	var ids: Array = _selection.duplicate()
	if _multi or click.shift_pressed or click.is_command_or_control_pressed():
		if ids.has(id):
			ids.erase(id)
		else:
			ids.append(id)
	else:
		ids = [id]
	_run({"cmd": "select", "ids": ids}, "other")


func _render_props() -> void:
	_number_fields.clear()
	if _props_box == null or not is_instance_valid(_props_box) or _fc == null:
		return
	_clear(_props_box)
	var picked := _picked()
	if picked.is_empty():
		var box := _section()
		box.add_child(_label("Select a layer to edit it.", 12, FAINT))
		return
	var first: Dictionary = picked[0]
	var one := picked.size() == 1
	var kind := str(first.get("kind", ""))
	var drawable := kind != "artwork" and kind != "image"
	if drawable:
		_fill_section(first)
		_outline_section(first)
	var general := _section()
	_slider(general, "Opacity", 0, 100, roundf(float(first.get("opacity", 1.0)) * 100.0), "%", func(v: float) -> Dictionary: return {"opacity": v / 100.0}, "opacity")
	if one and kind == "star":
		_slider(general, "Points", 3, 24, float(first.get("points", 5)), "", func(v: float) -> Dictionary: return {"points": int(v)}, "points")
		_slider(general, "Inner size", 5, 95, roundf(float(first.get("inner", 0.382)) * 100.0), "%", func(v: float) -> Dictionary: return {"inner": v / 100.0}, "inner")
	if one and kind == "polygon":
		_slider(general, "Sides", 3, 12, float(first.get("sides", 6)), "", func(v: float) -> Dictionary: return {"sides": int(v)}, "sides")
	if one and kind == "rect":
		_slider(general, "Corners", 0, 50, roundf(float(first.get("corner", 0.0)) * 100.0), "%", func(v: float) -> Dictionary: return {"corner": v / 100.0}, "corner")
	if one and kind == "text":
		_text_fields(general, first)
	if one:
		_position_section(first)
	var arrange := _section()
	arrange.add_child(_section_title("Arrange"))
	var arrange_row := _row(6)
	for entry in ARRANGE:
		var node := _button(str(entry[1]))
		node.pressed.connect(_run.bind({"cmd": "arrange", "ids": _selection.duplicate(), "to": str(entry[0])}, "other"))
		arrange_row.add_child(node)
	arrange.add_child(arrange_row)
	var mirror := _section()
	mirror.add_child(_section_title("Mirror"))
	var mirror_row := _row(6)
	for entry in [["Flip horizontally", "x", false, "flipH"], ["Flip vertically", "y", false, "flipV"], ["Mirror copy", "x", true, ""]]:
		var node := _button(str(entry[0]))
		if not str(entry[3]).is_empty():
			node.icon = _icon(str(entry[3]), 13)
		node.pressed.connect(_run.bind({"cmd": "mirror", "ids": _selection.duplicate(), "axis": str(entry[1]), "copy": bool(entry[2])}, "other"))
		mirror_row.add_child(node)
	mirror.add_child(mirror_row)
	var align := _section()
	align.add_child(_section_title("Align"))
	var align_grid := GridContainer.new()
	align_grid.columns = 3
	align_grid.add_theme_constant_override("h_separation", 5)
	align_grid.add_theme_constant_override("v_separation", 5)
	for entry in ALIGN:
		var node := _button(str(entry[2]), false, Vector4(5, 6, 5, 6), 14)
		node.tooltip_text = str(entry[1])
		node.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		_own(node)
		node.pressed.connect(_run.bind({"cmd": "align", "ids": _selection.duplicate(), "to": str(entry[0])}, "other"))
		align_grid.add_child(node)
	align.add_child(align_grid)
	if picked.size() > 1:
		var combine := _section()
		combine.add_child(_section_title("Combine"))
		var combine_row := _row(6)
		for entry in COMBINE:
			var node := _button(str(entry[1]))
			node.pressed.connect(_run.bind({"cmd": "boolean", "ids": _selection.duplicate(), "op": str(entry[0])}, "other"))
			combine_row.add_child(node)
		combine.add_child(combine_row)
	var last := _section(false)
	var last_row := _row(6)
	var copy_button := _button("Duplicate")
	copy_button.pressed.connect(_run.bind({"cmd": "duplicate", "ids": _selection.duplicate()}, "other"))
	last_row.add_child(copy_button)
	var delete_button := _button("Delete")
	_styles(delete_button, RAISED, DANGER_LINE, Vector4(10, 7, 10, 7))
	_ink(delete_button, DANGER_INK)
	delete_button.pressed.connect(_run.bind({"cmd": "delete", "ids": _selection.duplicate()}, "other"))
	last_row.add_child(delete_button)
	last.add_child(last_row)


func _set_fill_first(colour: String, gesture := "") -> void:
	var first: Dictionary = _picked()[0] if not _picked().is_empty() else {}
	var fill: Variant = first.get("fill", "#ffffff")
	if fill is Dictionary:
		var gradient: Dictionary = (fill as Dictionary).duplicate(true)
		var stops: Array = gradient.get("stops", [])
		gradient["stops"] = [{"at": 0, "color": colour}] + stops.slice(1)
		_patch({"fill": gradient}, gesture)
	else:
		_patch({"fill": colour}, gesture)


func _fill_section(first: Dictionary) -> void:
	var fill: Variant = first.get("fill", "#ffffff")
	var gradient := fill is Dictionary
	var box := _section()
	box.add_child(_section_title("Fill"))
	var grid := GridContainer.new()
	var room := (_panel_width() if _phone else RIGHT_WIDTH - 27.0)
	grid.columns = maxi(1, int(floor((room + 5.0) / (25.0 + 5.0))))
	grid.add_theme_constant_override("h_separation", 5)
	grid.add_theme_constant_override("v_separation", 5)
	var side := (room - 5.0 * float(grid.columns - 1)) / float(grid.columns)
	for item in _catalog.get("palette", []):
		var hex := str(item)
		var swatch := Button.new()
		swatch.focus_mode = Control.FOCUS_NONE
		swatch.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
		swatch.custom_minimum_size = Vector2(side, side)
		swatch.tooltip_text = hex
		var on := _first_colour(fill).to_lower() == hex.to_lower()
		var style := UI.box(Color(hex), UiTheme.accented(UI.ACCENT) if on else Color(1, 1, 1, 0.22), 6, 2 if on else 1)
		for entry in ["normal", "focus", "hover", "pressed", "hover_pressed", "disabled"]:
			swatch.add_theme_stylebox_override(entry, style)
		swatch.pressed.connect(func() -> void:
			_set_fill_first(hex)
			_props_key = ""
			_render_props.call_deferred())
		grid.add_child(_own(swatch))
	box.add_child(grid)
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 6)
	row.add_child(_colour_input(_first_colour(fill), "Custom colour", func(hex: String, gesture: String) -> void: _set_fill_first(hex, gesture), "fill"))
	var custom := _label("Custom colour", 12, MUTED)
	custom.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	custom.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(custom)
	var solid := _button("Solid", not gradient, Vector4(8, 5, 8, 5))
	solid.pressed.connect(_set_fill_mode.bind(false))
	row.add_child(solid)
	var blend := _button("Gradient", gradient, Vector4(8, 5, 8, 5))
	blend.pressed.connect(_set_fill_mode.bind(true))
	row.add_child(blend)
	box.add_child(row)
	if gradient:
		var pair := HBoxContainer.new()
		pair.add_theme_constant_override("separation", 6)
		pair.add_child(_colour_input(_first_colour(fill), "First colour", func(hex: String, gesture: String) -> void: _set_fill_first(hex, gesture), "fill"))
		pair.add_child(_colour_input(_second_colour(fill), "Second colour", _set_fill_second, "second"))
		box.add_child(pair)
		_slider(box, "Angle", 0, 360, float((fill as Dictionary).get("angle", 0)), "°", _angle_patch, "angle")


func _gradient_of_first() -> Dictionary:
	var picked := _picked()
	if picked.is_empty():
		return {}
	var fill: Variant = (picked[0] as Dictionary).get("fill", "#ffffff")
	return (fill as Dictionary).duplicate(true) if fill is Dictionary else {}


func _set_fill_mode(gradient: bool) -> void:
	var picked := _picked()
	if picked.is_empty():
		return
	var fill: Variant = (picked[0] as Dictionary).get("fill", "#ffffff")
	if gradient == (fill is Dictionary):
		return
	if gradient:
		_patch({"fill": {"type": "linear", "angle": 90, "stops": [{"at": 0, "color": _first_colour(fill)}, {"at": 1, "color": "#000000"}]}}, "", "other")
	else:
		_patch({"fill": _first_colour(fill)}, "", "other")


func _set_fill_second(hex: String, gesture: String) -> void:
	var changed := _gradient_of_first()
	if changed.is_empty():
		return
	var stops: Array = changed.get("stops", [])
	changed["stops"] = [stops[0] if not stops.is_empty() else {"at": 0, "color": "#ffffff"}, {"at": 1, "color": hex}]
	_patch({"fill": changed}, gesture)


func _angle_patch(v: float) -> Dictionary:
	var changed := _gradient_of_first()
	changed["angle"] = v
	return {"fill": changed}


func _outline_section(first: Dictionary) -> void:
	var stroke := str(first.get("stroke", ""))
	var box := _section()
	box.add_child(_section_title("Outline"))
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 6)
	var none := _button("None", stroke.is_empty(), Vector4(8, 5, 8, 5))
	none.pressed.connect(_patch.bind({"stroke": ""}, "", "other"))
	row.add_child(none)
	row.add_child(_colour_input(stroke if not stroke.is_empty() else "#000000", "Outline colour", func(hex: String, gesture: String) -> void: _patch({"stroke": hex}, gesture), "stroke"))
	box.add_child(row)
	if not stroke.is_empty():
		_slider(box, "Width", 1, 60, float(first.get("strokeWidth", 6.0)) if float(first.get("strokeWidth", 0.0)) > 0.0 else 6.0, "", func(v: float) -> Dictionary: return {"strokeWidth": v}, "width")


func _slider(box: VBoxContainer, title: String, low: float, high: float, value: float, suffix: String, patcher: Callable, gesture: String) -> HSlider:
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 7)
	var label := _label(title, 12, MUTED)
	label.custom_minimum_size.x = 99
	label.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	label.clip_text = true
	label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	row.add_child(label)
	var slider := HSlider.new()
	slider.min_value = low
	slider.max_value = high
	slider.step = 1
	slider.value = clampf(value, low, high)
	slider.focus_mode = Control.FOCUS_NONE
	slider.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	slider.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	slider.add_theme_stylebox_override("slider", UI.box(Color(1, 1, 1, 0.14), Color(0, 0, 0, 0), 3, 0, Vector4(0, 2, 0, 2)))
	slider.add_theme_stylebox_override("grabber_area", UI.box(Color("#9a9aa2"), Color(0, 0, 0, 0), 3, 0, Vector4(0, 2, 0, 2)))
	slider.add_theme_stylebox_override("grabber_area_highlight", UI.box(Color("#b4b4bb"), Color(0, 0, 0, 0), 3, 0, Vector4(0, 2, 0, 2)))
	row.add_child(slider)
	var readout := _label(_readout(slider.value, suffix), 12, TEXT)
	readout.custom_minimum_size.x = 45
	readout.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	readout.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	row.add_child(_own(readout))
	slider.value_changed.connect(func(v: float) -> void:
		readout.text = _readout(v, suffix)
		_patch(patcher.call(v), gesture))
	slider.drag_ended.connect(_on_slider_done)
	slider.gui_input.connect(_on_slider_input)
	box.add_child(row)
	return slider


func _readout(value: float, suffix: String) -> String:
	return "%s%s" % [String.num(roundf(value * 100.0) / 100.0), suffix]


func _on_slider_done(_changed: bool) -> void:
	_done()


func _on_slider_input(event: InputEvent) -> void:
	if event is InputEventMouseButton and not (event as InputEventMouseButton).pressed:
		_done()


func _text_fields(box: VBoxContainer, first: Dictionary) -> void:
	var gap := Control.new()
	gap.custom_minimum_size.y = 2
	box.add_child(gap)
	box.add_child(_label("Text", 11, MUTED))
	var words := _field()
	words.max_length = 120
	words.text = str(first.get("text", ""))
	words.text_changed.connect(_on_layer_text)
	words.focus_exited.connect(_done)
	box.add_child(_own(words))
	var row := _row(6)
	var face_row := HBoxContainer.new()
	face_row.add_theme_constant_override("separation", 6)
	var face_label := _label("Typeface", 12, MUTED)
	face_label.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	face_row.add_child(face_label)
	var ids := _font_ids()
	var font_id := str(first.get("font", "cinzel"))
	var face := _select(_font_labels(), ids.find(font_id))
	face.item_selected.connect(_on_layer_face)
	face_row.add_child(face)
	row.add_child(face_row)
	var family := _family(font_id)
	var faces: Array = family.get("faces", [])
	var slanted := false
	for item in faces:
		if bool((item as Dictionary).get("italic", false)):
			slanted = true
	if slanted:
		var italic := _button("Italic", bool(first.get("italic", false)), Vector4(8, 5, 8, 5))
		italic.add_theme_font_override("font", _italic_font())
		italic.pressed.connect(_patch.bind({"italic": not bool(first.get("italic", false))}, "", "other"))
		row.add_child(italic)
	else:
		var weight_row := HBoxContainer.new()
		weight_row.add_theme_constant_override("separation", 6)
		var weight_label := _label("Weight", 12, MUTED)
		weight_label.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		weight_row.add_child(weight_label)
		var weights: Array = []
		for item in faces:
			weights.append(int((item as Dictionary).get("weight", 400)))
		var names: Array = []
		for weight in weights:
			names.append(str(weight))
		var weight_pick := _select(names, weights.find(int(first.get("weight", 700))))
		weight_pick.item_selected.connect(_on_layer_weight.bind(weights))
		weight_row.add_child(weight_pick)
		row.add_child(weight_row)
	box.add_child(row)
	_slider(box, "Letter spacing", -20, 100, roundf(float(first.get("spacing", 0.0)) * 100.0), "%", func(v: float) -> Dictionary: return {"spacing": v / 100.0}, "spacing")


func _on_layer_text(value: String) -> void:
	if not value.strip_edges().is_empty():
		_patch({"text": value}, "text")


func _on_layer_face(index: int) -> void:
	var ids := _font_ids()
	if index >= 0 and index < ids.size():
		var chosen_id := str(ids[index])
		_patch({"font": chosen_id, "weight": 700 if chosen_id == "cinzel" else 400, "italic": false}, "", "other")


func _on_layer_weight(index: int, weights: Array) -> void:
	if index >= 0 and index < weights.size():
		_patch({"weight": int(weights[index])}, "", "other")


func _italic_font() -> Font:
	var variation := FontVariation.new()
	variation.base_font = UI.font(600)
	variation.variation_transform = Transform2D(Vector2(1.0, 0.2), Vector2(0.0, 1.0), Vector2.ZERO)
	return variation


func _position_section(first: Dictionary) -> void:
	var box := _section()
	box.add_child(_section_title("Position"))
	var grid := GridContainer.new()
	grid.columns = 5
	grid.add_theme_constant_override("h_separation", 5)
	grid.add_theme_constant_override("v_separation", 2)
	var keys := ["x", "y", "w", "h", "rot"]
	for label_text in ["X", "Y", "W", "H", "°"]:
		var label := _label(str(label_text), 10, MUTED)
		grid.add_child(_own(label))
	for key in keys:
		var field := _field()
		field.custom_minimum_size.x = 1
		field.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		field.text = _number_text(float(first.get(key, 0.0)))
		field.text_changed.connect(_on_number_typed.bind(str(key)))
		field.focus_exited.connect(_on_number_left.bind(str(key)))
		_number_fields[key] = field
		grid.add_child(_own(field))
	box.add_child(grid)


func _on_number_typed(value: String, key: String) -> void:
	if value.strip_edges().is_valid_float():
		_patch({key: value.strip_edges().to_float()}, key)


func _number_text(value: float) -> String:
	return String.num(roundf(value * 10.0) / 10.0)


func _on_number_left(key: String) -> void:
	_done()
	var layer: Dictionary = _by_id.get(_selection[0], {}) if _selection.size() == 1 else {}
	var field: LineEdit = _number_fields.get(key)
	if field and is_instance_valid(field) and not layer.is_empty():
		field.text = _number_text(float(layer.get(key, 0.0)))


func _sync_numbers() -> void:
	if _selection.size() != 1:
		return
	var layer: Dictionary = _by_id.get(_selection[0], {})
	for key in _number_fields:
		var field: LineEdit = _number_fields[key]
		if is_instance_valid(field) and not field.has_focus():
			field.text = _number_text(float(layer.get(key, 0.0)))


func _save() -> void:
	if _saving or _closing or _fc == null:
		return
	var svg := str(_fc.export_svg())
	if svg.is_empty():
		_show_notice(str(_fc.last_error()), "The flag could not be saved:")
		return
	if not _saver.is_valid():
		_close(false)
		return
	_saving = true
	_save_button.text = "Saving…"
	_save_button.disabled = true
	var answer: Variant = await _saver.call("data:image/svg+xml;base64," + Marshalls.utf8_to_base64(svg))
	if _closing:
		return
	_saving = false
	_save_button.text = "Save flag"
	_save_button.disabled = false
	var problem := str(answer) if answer != null else ""
	if not problem.is_empty():
		_show_notice(problem, "The flag could not be saved:")
		return
	_close(true)


func _open_about() -> void:
	if _about and is_instance_valid(_about):
		return
	_body.visible = false
	var scroll := ScrollContainer.new()
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	var centre := HBoxContainer.new()
	centre.alignment = BoxContainer.ALIGNMENT_CENTER
	centre.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var column := VBoxContainer.new()
	column.add_theme_constant_override("separation", 13)
	column.custom_minimum_size.x = minf(736.0, get_viewport_rect().size.x - 40.0)
	column.add_child(_label("About the flag creator", 17, TEXT, 700))
	var said := _label("The flag creator is built on VectorCraft's geometry and path operations (MIT or Apache-2.0).", 13, MUTED)
	said.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	said.custom_minimum_size.x = 1
	column.add_child(said)
	var meta := _label(VECTORCRAFT, 12, FAINT)
	meta.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	meta.custom_minimum_size.x = 1
	column.add_child(_own(meta))
	column.add_child(_section_title("Licences"))
	var parts := PackedStringArray()
	for file in LICENCE_FILES:
		var path := UI.repo_path("public/licenses".path_join(str(file)))
		if FileAccess.file_exists(path):
			parts.append(FileAccess.get_file_as_string(path).strip_edges())
	var pre := PanelContainer.new()
	pre.add_theme_stylebox_override("panel", UI.box(BG, LINE, 8, 1, Vector4(13, 13, 13, 13)))
	var pre_scroll := ScrollContainer.new()
	pre_scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	pre_scroll.custom_minimum_size.y = roundf(get_viewport_rect().size.y * 0.5)
	var licence := _label(("\n\n" + "-".repeat(40) + "\n\n").join(parts), 11, MUTED)
	licence.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	licence.custom_minimum_size.x = 1
	licence.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	pre_scroll.add_child(_own(licence))
	pre.add_child(pre_scroll)
	column.add_child(pre)
	var shut := _button("Close")
	shut.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	shut.pressed.connect(_close_about)
	column.add_child(shut)
	centre.add_child(column)
	scroll.add_child(_margin(centre, 19, 19, 19, 19))
	_about = scroll
	_card.get_child(0).add_child(_about)


func _close_about() -> void:
	if _about and is_instance_valid(_about):
		_about.queue_free()
	_about = null
	if _body:
		_body.visible = true


func _input(event: InputEvent) -> void:
	if _closing or _fc == null or not (event is InputEventKey) or not (event as InputEventKey).pressed:
		return
	var key := event as InputEventKey
	var viewport := get_viewport()
	if _about and is_instance_valid(_about):
		if key.keycode == KEY_ESCAPE:
			_close_about()
			viewport.set_input_as_handled()
		return
	var command := key.is_command_or_control_pressed()
	if command and (key.keycode == KEY_Z or key.keycode == KEY_Y):
		_run({"cmd": "redo" if key.keycode == KEY_Y or key.shift_pressed else "undo"}, "other")
		viewport.set_input_as_handled()
		return
	var focus := viewport.gui_get_focus_owner()
	if focus is LineEdit or focus is TextEdit:
		return
	if key.keycode == KEY_ESCAPE:
		if not _selection.is_empty():
			_run({"cmd": "select", "ids": []}, "other")
		else:
			_request_close()
		viewport.set_input_as_handled()
		return
	if _selection.is_empty():
		return
	var step_by := 20.0 if key.shift_pressed else 2.0
	var handled := true
	match key.keycode:
		KEY_DELETE, KEY_BACKSPACE:
			_run({"cmd": "delete", "ids": _selection.duplicate()}, "other")
		KEY_D:
			if command:
				_run({"cmd": "duplicate", "ids": _selection.duplicate()}, "other")
			else:
				handled = false
		KEY_LEFT:
			_run({"cmd": "move", "ids": _selection.duplicate(), "dx": -step_by, "dy": 0}, "canvas")
		KEY_RIGHT:
			_run({"cmd": "move", "ids": _selection.duplicate(), "dx": step_by, "dy": 0}, "canvas")
		KEY_UP:
			_run({"cmd": "move", "ids": _selection.duplicate(), "dx": 0, "dy": -step_by}, "canvas")
		KEY_DOWN:
			_run({"cmd": "move", "ids": _selection.duplicate(), "dx": 0, "dy": step_by}, "canvas")
		_:
			handled = false
	if handled:
		viewport.set_input_as_handled()


func _unhandled_key_input(event: InputEvent) -> void:
	if not _closing and event is InputEventKey:
		get_viewport().set_input_as_handled()


func _process(_delta: float) -> void:
	if _canvas == null or _fc == null or _closing or not _canvas.is_visible_in_tree():
		return
	if _phone:
		var tall := maxf(170.0, roundf(get_viewport_rect().size.y * 0.38))
		if absf(_canvas.custom_minimum_size.y - tall) > 0.5:
			_canvas.custom_minimum_size.y = tall
	if _canvas.size.x < 8.0 or _canvas.size.y < 8.0:
		return
	var wanted := _scale()
	if not _view_dirty and is_equal_approx(wanted, _view_scale):
		return
	_view_dirty = false
	_view_scale = wanted
	_texture = DPITexture.create_from_string(str(_fc.view_svg()), wanted)
	_canvas.queue_redraw()


func _on_canvas_resized() -> void:
	_view_dirty = true


func _scale() -> float:
	var flag := _flag_size()
	var pad := 20.0
	return maxf(0.05, minf((_canvas.size.x - pad * 2.0) / flag.x, (_canvas.size.y - pad * 2.0) / flag.y))


func _flag_rect() -> Rect2:
	var flag := _flag_size()
	var factor := _scale()
	var extent := Vector2(maxf(1.0, floorf(flag.x * factor)), maxf(1.0, floorf(flag.y * factor)))
	return Rect2(((_canvas.size - extent) * 0.5).round(), extent)


func _to_screen(point: Vector2) -> Vector2:
	var rect := _flag_rect()
	return rect.position + point * (rect.size / _flag_size())


func _to_flag(point: Vector2) -> Vector2:
	var rect := _flag_rect()
	return (point - rect.position) / (rect.size / _flag_size())


func _box_point(layer: Dictionary, local: Vector2) -> Vector2:
	var centre := Vector2(float(layer.get("x", 0.0)), float(layer.get("y", 0.0)))
	return _to_screen(centre + local.rotated(deg_to_rad(float(layer.get("rot", 0.0)))))


func _corners(layer: Dictionary) -> PackedVector2Array:
	var half := Vector2(float(layer.get("w", 0.0)), float(layer.get("h", 0.0))) * 0.5
	return PackedVector2Array([_box_point(layer, Vector2(-half.x, -half.y)), _box_point(layer, Vector2(half.x, -half.y)), _box_point(layer, Vector2(half.x, half.y)), _box_point(layer, Vector2(-half.x, half.y))])


func _grip() -> float:
	return 11.0 if _phone else 5.0


func _handle_points(layer: Dictionary) -> Array:
	var half := Vector2(float(layer.get("w", 0.0)), float(layer.get("h", 0.0))) * 0.5
	var points: Array = []
	for handle in HANDLES:
		var at: Vector2 = handle
		points.append(_box_point(layer, Vector2(at.x * half.x, at.y * half.y)))
	var top := _box_point(layer, Vector2(0, -half.y))
	points.append(top + Vector2(0, -1).rotated(deg_to_rad(float(layer.get("rot", 0.0)))) * 24.0)
	return points


func _handle_at(point: Vector2) -> int:
	var layer := _single()
	if layer.is_empty():
		return -1
	var points := _handle_points(layer)
	var reach := _grip() + (4.0 if _phone else 6.0)
	if (points[ROTATE_HANDLE] as Vector2).distance_to(point) <= reach + 1.0:
		return ROTATE_HANDLE
	for index in range(HANDLES.size()):
		var at: Vector2 = points[index]
		if absf(at.x - point.x) <= reach and absf(at.y - point.y) <= reach:
			return index
	return -1


func _dashed(polygon: PackedVector2Array, colour: Color, width: float) -> void:
	for index in range(polygon.size() - 1):
		_canvas.draw_dashed_line(polygon[index], polygon[index + 1], colour, width, 4.0, false, true)


func _draw_canvas() -> void:
	_canvas.draw_rect(Rect2(Vector2.ZERO, _canvas.size), STAGE)
	if _fc == null:
		return
	var rect := _flag_rect()
	_canvas.draw_rect(rect.grow(6.0), Color(0, 0, 0, 0.18))
	_canvas.draw_rect(rect.grow(3.0), Color(0, 0, 0, 0.25))
	if _texture:
		_canvas.draw_texture_rect(_texture, rect, false)
	_canvas.draw_rect(rect.grow(0.5), Color(1, 1, 1, 0.16), false, 1.0)
	var accent := UiTheme.accented(UI.ACCENT)
	for item in _guides:
		var guide: Dictionary = item
		var at := float(guide.get("at", 0.0))
		if str(guide.get("axis", "")) == "x":
			var x := _to_screen(Vector2(at, 0)).x
			_canvas.draw_dashed_line(Vector2(x, 0), Vector2(x, _canvas.size.y), accent, 1.0, 5.0)
		else:
			var y := _to_screen(Vector2(0, at)).y
			_canvas.draw_dashed_line(Vector2(0, y), Vector2(_canvas.size.x, y), accent, 1.0, 5.0)
	for id in _selection:
		var layer: Dictionary = _by_id.get(id, {})
		if layer.is_empty():
			continue
		var corners := _corners(layer)
		corners.append(corners[0])
		if bool(layer.get("locked", false)):
			_dashed(corners, accent, 1.5)
		else:
			_canvas.draw_polyline(corners, accent, 1.5, true)
	var single := _single()
	if single.is_empty():
		return
	var points := _handle_points(single)
	var top: Vector2 = _box_point(single, Vector2(0, -float(single.get("h", 0.0)) * 0.5))
	var turn: Vector2 = points[ROTATE_HANDLE]
	_canvas.draw_line(top, turn, accent, 1.5, true)
	var grip := _grip()
	_canvas.draw_circle(turn, grip + 1.5, HANDLE_FILL, true, -1.0, true)
	_canvas.draw_circle(turn, grip + 1.5, accent, false, 1.5, true)
	var angle := deg_to_rad(float(single.get("rot", 0.0)))
	for index in range(HANDLES.size()):
		var at: Vector2 = points[index]
		var square := PackedVector2Array()
		for corner in [Vector2(-grip, -grip), Vector2(grip, -grip), Vector2(grip, grip), Vector2(-grip, grip)]:
			square.append(at + (corner as Vector2).rotated(angle))
		_canvas.draw_colored_polygon(square, HANDLE_FILL)
		square.append(square[0])
		_canvas.draw_polyline(square, STAGE, 1.2, true)


func _on_canvas_input(event: InputEvent) -> void:
	if _fc == null:
		return
	if event is InputEventMouseButton:
		var click := event as InputEventMouseButton
		if click.button_index != MOUSE_BUTTON_LEFT:
			return
		if click.pressed:
			_press(click.position, _multi or click.shift_pressed or click.is_command_or_control_pressed())
		else:
			_release()
		_canvas.accept_event()
	elif event is InputEventMouseMotion:
		var motion := event as InputEventMouseMotion
		if _drag.is_empty():
			_hover(motion.position)
		else:
			_drag_to(motion.position, motion.shift_pressed, motion.alt_pressed)
		_canvas.accept_event()


func _hover(point: Vector2) -> void:
	var handle := _handle_at(point)
	var shape := Control.CURSOR_ARROW
	if handle == ROTATE_HANDLE:
		shape = Control.CURSOR_DRAG
	elif handle >= 0:
		var at: Vector2 = HANDLES[handle]
		shape = Control.CURSOR_FDIAGSIZE if at.x == at.y else (Control.CURSOR_BDIAGSIZE if at.x != 0.0 and at.y != 0.0 else (Control.CURSOR_HSIZE if at.x != 0.0 else Control.CURSOR_VSIZE))
	if _canvas.mouse_default_cursor_shape != shape:
		_canvas.mouse_default_cursor_shape = shape


func _press(point: Vector2, toggling: bool) -> void:
	get_viewport().gui_release_focus()
	_drag = {}
	var handle := _handle_at(point)
	if handle >= 0:
		var layer := _single()
		_drag = {"kind": "rotate" if handle == ROTATE_HANDLE else "resize", "handle": handle, "layer": layer.duplicate(), "id": str(layer.get("id", "")), "gesture": _gesture("rotate" if handle == ROTATE_HANDLE else "resize"), "moved": false}
		return
	var at := _to_flag(point)
	var hit := str(_fc.hit(at.x, at.y))
	if hit.is_empty():
		if not toggling and not _selection.is_empty():
			_run({"cmd": "select", "ids": []}, "other")
		return
	var ids: Array = _selection.duplicate()
	if toggling:
		if ids.has(hit):
			ids.erase(hit)
		else:
			ids.append(hit)
		_run({"cmd": "select", "ids": ids}, "other")
		return
	if not ids.has(hit):
		ids = [hit]
		_run({"cmd": "select", "ids": ids}, "other")
	var primary: Dictionary = _by_id.get(hit, {})
	var origin := Vector2(float(primary.get("x", 0.0)), float(primary.get("y", 0.0)))
	_drag = {"kind": "move", "ids": ids, "primary": hit, "start": at, "origin": origin, "at": origin, "moved": false, "gesture": _gesture("move")}


func _drag_to(point: Vector2, shift: bool, alt: bool) -> void:
	var p := _to_flag(point)
	var factor := _scale()
	match str(_drag.get("kind", "")):
		"move":
			var start: Vector2 = _drag["start"]
			var want := p - start
			if not bool(_drag.get("moved", false)) and want.length() * factor < 3.0:
				return
			_drag["moved"] = true
			var origin: Vector2 = _drag["origin"]
			var at: Vector2 = _drag["at"]
			var have := at - origin
			var cmd := {"cmd": "move", "ids": _drag["ids"], "dx": want.x - have.x, "dy": want.y - have.y, "gesture": str(_drag["gesture"])}
			if not alt:
				cmd["snap"] = SNAP_PX / factor
			var reply := _run(cmd, "canvas")
			var moved: Dictionary = _by_id.get(str(_drag["primary"]), {})
			if not reply.is_empty() and not moved.is_empty():
				_drag["at"] = Vector2(float(moved.get("x", 0.0)), float(moved.get("y", 0.0)))
		"rotate":
			var layer: Dictionary = _drag["layer"]
			var centre := Vector2(float(layer.get("x", 0.0)), float(layer.get("y", 0.0)))
			var degrees := rad_to_deg(atan2(p.y - centre.y, p.x - centre.x)) + 90.0
			if shift:
				degrees = roundf(degrees / 15.0) * 15.0
			else:
				var near := roundf(degrees / 45.0) * 45.0
				if absf(degrees - near) < 3.0:
					degrees = near
			degrees = fposmod(degrees + 180.0, 360.0) - 180.0
			_drag["moved"] = true
			_run({"cmd": "set", "ids": [str(_drag["id"])], "patch": {"rot": degrees}, "gesture": str(_drag["gesture"])}, "canvas")
		"resize":
			_resize_to(p, shift)


func _resize_to(p: Vector2, shift: bool) -> void:
	var layer: Dictionary = _drag["layer"]
	var centre := Vector2(float(layer.get("x", 0.0)), float(layer.get("y", 0.0)))
	var wide := float(layer.get("w", 1.0))
	var tall := float(layer.get("h", 1.0))
	var angle := deg_to_rad(float(layer.get("rot", 0.0)))
	var handle: Vector2 = HANDLES[int(_drag["handle"])]
	var local := (p - centre).rotated(-angle)
	var anchor := Vector2(-handle.x * wide * 0.5, -handle.y * tall * 0.5)
	var new_w := maxf(2.0, absf(local.x - anchor.x)) if handle.x != 0.0 else wide
	var new_h := maxf(2.0, absf(local.y - anchor.y)) if handle.y != 0.0 else tall
	if handle.x != 0.0 and handle.y != 0.0 and KEEP_ASPECT.has(str(layer.get("kind", ""))) != shift:
		var grow := maxf(new_w / wide, new_h / tall)
		new_w = wide * grow
		new_h = tall * grow
	var sx := (signf(local.x - anchor.x) if signf(local.x - anchor.x) != 0.0 else handle.x) if handle.x != 0.0 else 0.0
	var sy := (signf(local.y - anchor.y) if signf(local.y - anchor.y) != 0.0 else handle.y) if handle.y != 0.0 else 0.0
	var middle := Vector2(anchor.x + sx * new_w * 0.5 if handle.x != 0.0 else 0.0, anchor.y + sy * new_h * 0.5 if handle.y != 0.0 else 0.0)
	var placed := centre + middle.rotated(angle)
	_drag["moved"] = true
	_run({"cmd": "set", "ids": [str(_drag["id"])], "patch": {"x": placed.x, "y": placed.y, "w": new_w, "h": new_h}, "gesture": str(_drag["gesture"])}, "canvas")


func _release() -> void:
	if _drag.is_empty():
		return
	var moved := bool(_drag.get("moved", false))
	_drag = {}
	_guides = []
	if moved:
		_run({"cmd": "endGesture"}, "canvas")
	_canvas.queue_redraw()
