extends SceneTree

const FlagCreator := preload("res://scripts/ui/flag_creator.gd")

var shots := ""
var started := 0
var passed := 0
var failed := 0
var saved_values: Array = []
var stage: SubViewport


func _initialize() -> void:
	shots = OS.get_environment("OH_SHOTS")
	started = Time.get_ticks_msec()
	_run.call_deferred()


func _say(text: String) -> void:
	print("[flag_creator %6d ms] %s" % [Time.get_ticks_msec() - started, text])


func _check(label: String, ok: bool, detail := "") -> void:
	if ok:
		passed += 1
		_say("PASS " + label)
	else:
		failed += 1
		_say("FAIL " + label + ("" if detail.is_empty() else " (" + detail + ")"))


func _frames(count: int) -> void:
	for i in range(count):
		await process_frame


func _shoot(shot_name: String) -> void:
	await _frames(4)
	if shots.is_empty() or DisplayServer.get_name() == "headless":
		return
	await RenderingServer.frame_post_draw
	stage.get_texture().get_image().save_png(shots.path_join(shot_name + ".png"))
	_say("screenshot " + shot_name)


func _saver(data_url: String) -> String:
	saved_values.append(data_url)
	await process_frame
	return ""


func _state(creator: Control) -> Dictionary:
	return creator.get("_state")


func _layers(creator: Control) -> Array:
	return (_state(creator).get("doc", {}) as Dictionary).get("layers", [])


func _texts(node: Node, out: PackedStringArray) -> PackedStringArray:
	if node is CanvasItem and not (node as CanvasItem).visible:
		return out
	if node is Label:
		out.append((node as Label).text)
	elif node is Button:
		out.append((node as Button).text)
	for child in node.get_children():
		_texts(child, out)
	return out


func _cell(node: Node, text: String) -> Button:
	if node is Label and (node as Label).text == text and (node as Label).is_visible_in_tree():
		var up := node.get_parent()
		while up and not (up is Button):
			up = up.get_parent()
		return up as Button
	for child in node.get_children():
		var found := _cell(child, text)
		if found:
			return found
	return null


func _button(node: Node, text: String) -> Button:
	if node is Button and (node as Button).text == text and (node as Button).is_visible_in_tree():
		return node
	for child in node.get_children():
		var found := _button(child, text)
		if found:
			return found
	return null


func _open(anchor: Control, options: Dictionary) -> Control:
	var creator: Control = FlagCreator.new(options)
	FlagCreator.mount(anchor, creator)
	creator.get_parent().reparent(stage, false)
	return creator


func _run() -> void:
	await _frames(2)
	_check("the app library has the flag creator core", FlagCreator.available())
	if not FlagCreator.available():
		_finish()
		return
	var phone := UI.phone_preview()
	stage = SubViewport.new()
	stage.size = Vector2i(phone) if phone != Vector2.ZERO else Vector2i(1440, 900)
	stage.render_target_update_mode = SubViewport.UPDATE_ALWAYS
	root.add_child(stage)
	var anchor := Control.new()
	stage.add_child(anchor)
	var creator: Control = _open(anchor, {"subject": "Estonia", "saver": _saver})
	await _frames(3)
	var catalog: Dictionary = creator.get("_catalog")
	_check("the catalog lists 13 starting designs and 30 symbols", (catalog.get("templates", []) as Array).size() == 13 and (catalog.get("symbols", []) as Array).size() == 30)
	_check("a new flag is 2:3 with one field", _layers(creator).size() == 1 and int(((_state(creator).get("doc", {}) as Dictionary).get("ratio", {}) as Dictionary).get("w", 0)) == 3)
	var words := _texts(creator, PackedStringArray())
	for wanted in ["Design a flag", "Estonia", "Flag shape", "Cancel", "Save flag", "Start", "Symbols", "Shapes", "Text", "Import", "Blank", "Central emblem", "Select a layer to edit it."]:
		_check("the creator shows \"%s\"" % wanted, words.has(wanted) or UI.phone(), ", ".join(words.slice(0, 30)))
	await _shoot("fc-01-open")
	_say("window %s, creator %s, canvas %s" % [root.get_visible_rect().size, creator.size, (creator.get("_canvas") as Control).size])
	var template := _cell(creator, "Three stripes")
	_check("the Three stripes template is offered", template != null)
	if template:
		template.pressed.emit()
	await _frames(2)
	_check("a template replaces the flag", _layers(creator).size() == 3, str(_layers(creator).size()))
	creator.call("_show_tab", "symbols")
	await _frames(2)
	var reply: Dictionary = creator.call("_run", {"cmd": "add", "kind": "symbol", "symbol": "star5", "fill": "#fcd116"}, "other")
	_check("a symbol is added and selected", bool(reply.get("ok", false)) and (creator.get("_selection") as Array).size() == 1)
	await _shoot("fc-02-symbol")
	var star_id := str((creator.get("_selection") as Array)[0])
	var star: Dictionary = (creator.get("_by_id") as Dictionary).get(star_id, {})
	var before := Vector2(float(star.get("x", 0.0)), float(star.get("y", 0.0)))
	var canvas: Control = creator.get("_canvas")
	var grab: Vector2 = creator.call("_to_screen", before)
	creator.call("_press", grab, false)
	creator.call("_drag_to", grab + Vector2(40, 0), false, true)
	creator.call("_drag_to", grab + Vector2(80, 0), false, true)
	creator.call("_release")
	await _frames(2)
	star = (creator.get("_by_id") as Dictionary).get(star_id, {})
	var scale_now := float(creator.call("_scale"))
	_check("dragging moves the symbol", absf(float(star.get("x", 0.0)) - (before.x + 80.0 / scale_now)) < 1.0, "%s -> %s" % [before.x, star.get("x")])
	creator.call("_run", {"cmd": "undo"}, "other")
	star = (creator.get("_by_id") as Dictionary).get(star_id, {})
	_check("one undo takes the whole drag back", is_equal_approx(float(star.get("x", 0.0)), before.x))
	creator.call("_run", {"cmd": "redo"}, "other")
	var handles: Array = creator.call("_handle_points", (creator.get("_by_id") as Dictionary).get(star_id, {}))
	_check("a selected layer has eight handles and a rotate handle", handles.size() == 9 and int(creator.call("_handle_at", handles[8])) == 8 and int(creator.call("_handle_at", handles[4])) == 4)
	_check("the canvas sits between the side columns", canvas != null and canvas.size.x > 300.0, str(canvas.size))
	creator.call("_show_tab", "text")
	await _frames(2)
	creator.set("_words", "CONCORDIA")
	creator.call("_add_text")
	await _frames(2)
	var text_layer: Dictionary = {}
	for item in _layers(creator):
		if str((item as Dictionary).get("kind", "")) == "text":
			text_layer = item
	_check("lettering is added in the game's typeface", not text_layer.is_empty() and float(text_layer.get("w", 0.0)) > float(text_layer.get("h", 0.0)) * 2.0 and (_state(creator).get("missingFonts", []) as Array).is_empty(), str(text_layer))
	await _shoot("fc-03-text")
	var problem: Dictionary = creator.call("_run", {"cmd": "boolean", "ids": [star_id], "op": "unite"}, "other")
	var notice: Control = creator.get("_notice_bar")
	_check("a refused command is told in the notice bar", not bool(problem.get("ok", true)) and notice.visible)
	var count_before := _layers(creator).size()
	creator.call("_import_svg", "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 30 20'><circle cx='15' cy='10' r='6' fill='#bc002d'/></svg>", false)
	_check("Place an SVG on the flag adds its shapes", _layers(creator).size() == count_before + 1)
	creator.call("_import_svg", "<html/>", false)
	var said := (creator.get("_notice_label") as Label).text
	_check("an SVG that cannot be read is refused with the reason", said.begins_with("That SVG could not be opened: ") and said.length() > 32, said)
	creator.call("_save")
	await _frames(4)
	_check("Save flag hands over one SVG flag value", saved_values.size() == 1 and str(saved_values[0]).begins_with("data:image/svg+xml;base64,"))
	var svg := FlagCreator.svg_of_value(str(saved_values[0])) if not saved_values.is_empty() else ""
	_check("the saved flag carries its design", FlagCreator.made_here(svg))
	_check("the creator closes after saving", not is_instance_valid(creator) or creator.is_queued_for_deletion() or bool(creator.get("_closing")))
	await _frames(2)
	var again: Control = _open(anchor, {"svg": svg, "current_svg": svg, "current_trace": FlagCreator.trace_of_svg(svg), "saver": _saver})
	await _frames(3)
	_check("a saved flag opens again as it was designed", _layers(again).size() == count_before + 1, str(_layers(again).size()))
	again.call("_show_tab", "import")
	await _frames(2)
	_check("the Import tab offers every way in", _button(again, "Open an SVG file") != null and _button(again, "Place an SVG on the flag") != null and _button(again, "Trace the current flag") != null and _button(again, "Edit the current flag") != null)
	var trace := _button(again, "Trace the current flag")
	if trace:
		trace.pressed.emit()
	await _frames(2)
	var kinds: Array = []
	for item in _layers(again):
		kinds.append(str((item as Dictionary).get("kind", "")))
	_check("tracing adds a locked picture on top", kinds.back() == "image")
	again.call("_request_close")
	_check("closing with changes asks first", (again.get("_confirm_bar") as Control).visible and not bool(again.get("_closing")))
	again.call("_close", false)
	await _frames(2)
	_check_cleaning()
	anchor.queue_free()
	await _frames(2)
	_finish()


# The review of 2026-12-03: every way a flag value or file reaches ThorVG is cleaned first.
func _check_cleaning() -> void:
	var plain := "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 3 2'><script>x()</script><rect width='3' height='2' fill='#ce1126'/></svg>"
	var b64 := Marshalls.utf8_to_base64(plain)
	for spelling in ["data:image/svg+xml ;base64,", "data: image/svg+xml;base64,", "DATA:IMAGE/SVG+XML; BASE64,", " data:image/svg\t+xml;base64,"]:
		_check("\"%s\" is read as an SVG flag" % spelling.strip_edges(), FlagCreator.svg_of_value(spelling + b64) == plain)
	_check("a PNG flag is not read as an SVG", FlagCreator.svg_of_value("data:image/png;base64,iVBORw0KGgo=").is_empty())
	var cleaned := str(ClassDB.class_call_static(&"FlagCraft", &"sanitize_svg", plain))
	_check("the core cleans an SVG before it is drawn", not cleaned.is_empty() and not cleaned.contains("script"), cleaned)
	_check("an ordinary SVG flag is still drawn", FlagCreator.trace_of_svg(plain).begins_with("data:image/png;base64,"))
	var bomb := "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 900 600'><defs><rect id='a0' width='1' height='1'/>"
	for i in range(1, 31):
		bomb += "<g id='a%d'><use href='#a%d'/><use href='#a%d' x='1'/></g>" % [i, i - 1, i - 1]
	bomb += "</defs><use href='#a30'/></svg>"
	var began := Time.get_ticks_msec()
	_check("a <use> chain that doubles 30 times is never drawn", FlagCreator.trace_of_svg(bomb).is_empty() and Time.get_ticks_msec() - began < 2000, "%d ms" % (Time.get_ticks_msec() - began))
	# Round two (the review of 2026-12-07). The same chain with a control character after every
	# id: the first clean used to write it as a live chain. And with its references spelled %61
	# for "a", which a drawing may read as "a" where the cleaner did not.
	var hidden := "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 900 600'><defs><rect id='a0" + char(127) + "' width='1' height='1'/>"
	for i in range(1, 31):
		hidden += "<g id='a%d%s'><use href='#a%d'/><use href='#a%d' x='1'/></g>" % [i, char(127), i - 1, i - 1]
	hidden += "</defs><use href='#a30'/></svg>"
	_check("the core refuses the chain with a control character after every id", str(ClassDB.class_call_static(&"FlagCraft", &"sanitize_svg", hidden)).is_empty())
	began = Time.get_ticks_msec()
	_check("and it is never drawn", FlagCreator.trace_of_svg(hidden).is_empty() and Time.get_ticks_msec() - began < 2000, "%d ms" % (Time.get_ticks_msec() - began))
	var percent := bomb.replace("href='#a", "href='#%61")
	var percent_clean := str(ClassDB.class_call_static(&"FlagCraft", &"sanitize_svg", percent))
	_check("references spelled %61 are dropped, so nothing multiplies", not percent_clean.is_empty() and not percent_clean.contains("href") and not percent_clean.contains("%61"), percent_clean.left(200))
	_check("cleaning what the core wrote changes nothing", str(ClassDB.class_call_static(&"FlagCraft", &"sanitize_svg", percent_clean)) == percent_clean)
	began = Time.get_ticks_msec()
	FlagCreator.trace_of_svg(percent)
	_check("and drawing that flag takes no time", Time.get_ticks_msec() - began < 2000, "%d ms" % (Time.get_ticks_msec() - began))
	# The one door every other panel draws an SVG through (ImageLoader.clean_svg): the Workshop's
	# flag textures, the political kit, the advisor's pictures, an institution's emblem, the war
	# map's flags.
	_check("the door hands out a cleaned SVG", ImageLoader.clean_svg(plain) == cleaned and not ImageLoader.clean_svg_bytes(plain.to_utf8_buffer()).is_empty())
	_check("the door hands out nothing for either chain", ImageLoader.clean_svg(bomb).is_empty() and ImageLoader.clean_svg_bytes(hidden.to_utf8_buffer()).is_empty())
	began = Time.get_ticks_msec()
	var kit: GDScript = load("res://scripts/editor/political_kit.gd")
	_check("the political kit draws an ordinary SVG and neither chain", kit != null and kit.call("decode_image", plain.to_utf8_buffer(), "flag.svg") != null and kit.call("decode_image", bomb.to_utf8_buffer(), "flag.svg") == null and kit.call("decode_image", hidden.to_utf8_buffer(), "flag.svg") == null and Time.get_ticks_msec() - began < 2000, "%d ms" % (Time.get_ticks_msec() - began))
	for script in ["res://scripts/editor/workshop_ui.gd", "res://scripts/ui/advisor_panel.gd", "res://scripts/ui/institutions_view.gd", "res://scripts/war/war_kit.gd"]:
		_check("%s still compiles" % script.get_file(), load(script) != null)
	var deep := "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 3 2'>" + "<g>".repeat(5000) + "<rect width='3' height='2'/>" + "</g>".repeat(5000) + "</svg>"
	_check("a file nested 5,000 deep is refused, not a crash", FlagCreator.trace_of_svg(deep).is_empty())
	var fc: Object = ClassDB.instantiate("FlagCraft")
	_check("opening a file nested 5,000 deep is refused, not a crash", not bool(fc.call("open", deep)))
	for file in FlagCreator.LICENCE_FILES:
		_check("the About lists %s" % file, FileAccess.file_exists(UI.repo_path("public/licenses".path_join(str(file)))))


func _finish() -> void:
	_say("%d passed, %d failed" % [passed, failed])
	quit(1 if failed > 0 else 0)
