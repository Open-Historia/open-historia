extends SceneTree

var main: Node
var shots := ""
var started := 0
var failures: PackedStringArray = []
var panel: AdvisorPanel
var chats: Array = []
var focused: Array = []
var widths: Array = []
var opened_actions := 0
var opened_projects := 0


func _initialize() -> void:
	var redraw := Node2D.new()
	root.add_child(redraw)
	process_frame.connect(redraw.queue_redraw)
	shots = OS.get_environment("OH_SHOTS")
	started = Time.get_ticks_msec()
	main = (load("res://main.tscn") as PackedScene).instantiate()
	root.mouse_passthrough = true
	root.add_child(main)
	_run.call_deferred()


func _say(text: String) -> void:
	print("[advisor %6d ms] %s" % [Time.get_ticks_msec() - started, text])


func _check(label: String, ok: bool, detail := "") -> void:
	_say("%s %s%s" % ["ok  " if ok else "FAIL", label, ("  (" + detail + ")") if not detail.is_empty() else ""])
	if not ok:
		failures.append(label)


func _frames(count: int) -> void:
	for i in range(count):
		await process_frame


func _wait(seconds: float) -> void:
	await create_timer(seconds).timeout


func _until(condition: Callable, seconds: float) -> bool:
	var deadline := Time.get_ticks_msec() + int(seconds * 1000.0)
	while Time.get_ticks_msec() < deadline:
		if condition.call():
			return true
		await process_frame
	return false


func _cover_gone() -> void:
	var shell: Variant = main.get("shell")
	if shell == null or shell.get("loading") == null:
		return
	var deadline := Time.get_ticks_msec() + 90000
	while (shell.loading as GameLoadingScreen).is_open() and Time.get_ticks_msec() < deadline:
		await process_frame
	await _wait(0.5)


func _shoot2x(name: String) -> void:
	if shots.is_empty():
		return
	var before := root.size
	root.size = Vector2i(before.x * 2, before.y * 2)
	root.content_scale_factor = 2.0
	await _frames(10)
	root.get_viewport().get_texture().get_image().save_png(shots.path_join(name + "@2x.png"))
	root.size = before
	root.content_scale_factor = 1.0
	await _frames(6)


func _shoot(name: String) -> void:
	await _frames(4)
	await RenderingServer.frame_post_draw
	if shots.is_empty():
		return
	root.get_viewport().get_texture().get_image().save_png(shots.path_join(name + ".png"))
	_say("screenshot " + name)


func _find_button(node: Node, text: String) -> Button:
	if node is Button and (node as Button).text == text and (node as Button).is_visible_in_tree():
		return node as Button
	for child in node.get_children():
		var found := _find_button(child, text)
		if found:
			return found
	return null


func _find_all_buttons(node: Node, text: String, into: Array = []) -> Array:
	if node is Button and (node as Button).text == text and (node as Button).is_visible_in_tree():
		into.append(node)
	for child in node.get_children():
		_find_all_buttons(child, text, into)
	return into


func _receipt_status(index: int) -> String:
	if panel.messages.size() <= index:
		return ""
	var receipts: Variant = (panel.messages[index] as Dictionary).get("actionReceipts")
	if typeof(receipts) != TYPE_DICTIONARY:
		return ""
	var entry: Variant = (receipts as Dictionary).get("proposal-0")
	return str((entry as Dictionary).get("status", "")) if typeof(entry) == TYPE_DICTIONARY else ""


func _sent_note() -> String:
	var note := ""
	for view in panel.views:
		for drafted in ((view as Dictionary).get("messageDrafts", []) if (view as Dictionary).get("messageDrafts") is Array else []):
			if not str((drafted as Dictionary).get("sentNote", "")).is_empty():
				note = str(drafted["sentNote"])
	return note


func _find_text(node: Node, text: String) -> bool:
	if node is Label and (node as Label).text == text and (node as Label).is_visible_in_tree():
		return true
	if node is RichTextLabel and (node as RichTextLabel).get_parsed_text() == text and (node as RichTextLabel).is_visible_in_tree():
		return true
	for child in node.get_children():
		if _find_text(child, text):
			return true
	return false


func _find_charts(node: Node) -> Array:
	var out: Array = []
	if node is AdvisorPanel.AdvisorChart and (node as Control).is_visible_in_tree():
		out.append(node)
	for child in node.get_children():
		out.append_array(_find_charts(child))
	return out


func _find_pictured(node: Node) -> RichTextLabel:
	if node is RichTextLabel and node.has_meta("pictures") and (node as Control).is_visible_in_tree():
		return node
	for child in node.get_children():
		var found := _find_pictured(child)
		if found:
			return found
	return null


func _find_chart(node: Node) -> Control:
	if node is AdvisorPanel.AdvisorChart and (node as Control).is_visible_in_tree():
		return node as Control
	for child in node.get_children():
		var found := _find_chart(child)
		if found:
			return found
	return null


func _visible_problem(node: Node) -> String:
	for child in node.get_children():
		if child is RichTextLabel and (child as RichTextLabel).is_visible_in_tree() and not (child as RichTextLabel).get_parsed_text().is_empty():
			return (child as RichTextLabel).get_parsed_text()
	return ""


func _scroll_to(control: Control) -> void:
	if control:
		panel.scroll.ensure_control_visible(control)
	await _frames(3)


func _doc(key: String) -> Variant:
	var reply: Dictionary = await main.engine.request("doc.read", {"key": key})
	return reply.get("result") if reply.get("ok", false) else null


func _press_enter(shift: bool) -> void:
	var key := InputEventKey.new()
	key.keycode = KEY_ENTER
	key.pressed = true
	key.shift_pressed = shift
	Input.parse_input_event(key)
	var up := InputEventKey.new()
	up.keycode = KEY_ENTER
	up.pressed = false
	up.shift_pressed = shift
	Input.parse_input_event(up)



func _clear_shell() -> void:
	var shell: ShellBoot = main.get("shell") as ShellBoot
	var built_by := Time.get_ticks_msec() + 30000
	while shell == null and Time.get_ticks_msec() < built_by:
		await process_frame
		shell = main.get("shell") as ShellBoot
	if shell == null:
		return
	var deadline := Time.get_ticks_msec() + 30000
	while shell.door_state == "deciding" and Time.get_ticks_msec() < deadline:
		await process_frame
	if shell.door != null and is_instance_valid(shell.door):
		shell.door.opened.emit()
	if not shell.notice_updates.is_empty():
		deadline = Time.get_ticks_msec() + 5000
		while not (shell.notice != null and is_instance_valid(shell.notice)) and Time.get_ticks_msec() < deadline:
			await process_frame
		for i in range(5):
			await process_frame
	if shell.notice != null and is_instance_valid(shell.notice):
		shell.notice.closed.emit()
	for i in range(3):
		await process_frame

func _run() -> void:
	await process_frame
	while not main.menu.visible:
		if Time.get_ticks_msec() - started > 90000:
			_say("FAIL the menu never appeared")
			_finish(1)
			return
		await process_frame
	_say("menu ready")
	await _clear_shell()
	await main._start_scenario("default")
	await _wait(0.4)
	main.picker._choose("France")
	await main._on_country_chosen("France", "medium")
	_say("game open")
	await _wait(1.0)
	await _cover_gone()

	panel = AdvisorPanel.new()
	main.hud.add_child(panel)
	panel.setup(main.engine, {"map_view": main.map_view})
	panel.open_thread.connect(func(target: Dictionary, draft: String) -> void: chats.append([str(target.get("name", "")), draft, str(target.get("fromDraft", "")), str(target.get("targetType", ""))]))
	panel.focus_point.connect(func(lng: float, lat: float, zoom: float) -> void: focused.append([lng, lat, zoom]))
	panel.open_actions.connect(func() -> void: opened_actions += 1)
	panel.open_projects.connect(func() -> void: opened_projects += 1)
	panel.width_changed.connect(func(width: float) -> void: widths.append(width))
	await _frames(2)
	_check("the closed drawer waits off the right edge", is_equal_approx(panel.offset_left, 0.0) and is_equal_approx(panel.offset_right, 320.0))
	panel.seed("Help me steady the budget.")
	panel.open()
	await _wait(0.2)
	_check("the drawer is still sliding in", panel.offset_left < 0.0 and panel.offset_left > -320.0, str(panel.offset_left))
	_check("the conversation loads on first open", await _until(func() -> bool: return panel._has_bootstrapped, 30.0))
	await _wait(0.5)
	_check("the drawer is full height, flush right, 320 wide", is_equal_approx(panel.offset_left, -320.0) and is_equal_approx(panel.offset_right, 0.0) and is_equal_approx(panel.offset_top, 0.0) and is_equal_approx(panel.offset_bottom, 0.0))
	_check("the header reads Advisor with its clear and close buttons", panel.header_title.text == "Advisor" and _find_button(panel, "🗑") != null and _find_button(panel, "✕") != null and _find_button(panel, "✕").tooltip_text == "Close advisor" and _find_button(panel, "🗑").tooltip_text == "Clear chat")
	_check("a seed before the load lands in the composer", panel._input.text == "Help me steady the budget.", panel._input.text)
	panel.seed("Keep the defence budget as it is.")
	_check("a second seed is appended, never sent", panel._input.text == "Help me steady the budget.\n\nKeep the defence budget as it is." and panel.messages.is_empty(), panel._input.text.replace("\n", "/"))
	panel.seed("Keep the defence budget as it is.")
	_check("the same seed twice leaves the composer alone", panel._input.text == "Help me steady the budget.\n\nKeep the defence budget as it is.")
	_check("the empty state says so", _find_text(panel, "No messages yet. Ask your advisor something!"))
	await _shoot("advisor-01-empty-seeded")

	panel._input.text = "Help me steady the budget."
	panel._update_send()
	panel._send_from_composer()
	await _wait(0.5)
	_check("the question is shown at once", panel.messages.size() == 1 and str(panel.messages[0].get("role", "")) == "user")
	_check("the send button is disabled while the advisor thinks", panel._send_button.disabled)
	await _shoot("advisor-02-thinking")
	_check("the reply streams in", await _until(func() -> bool: return not panel._live.is_empty(), 30.0))
	await _wait(0.9)
	await _shoot("advisor-03-streaming")
	_check("the turn finishes", await _until(func() -> bool: return not panel._loading, 60.0))
	await _wait(1.2)
	var reply: Dictionary = panel.messages[panel.messages.size() - 1] if not panel.messages.is_empty() else {}
	_check("the reply is kept as an advisor message", str(reply.get("role", "")) == "advisor")
	_check("the memory line is kept off the text", not str(reply.get("text", "")).contains("ADVISOR_MEMORY") and not str(reply.get("memory", "")).is_empty())
	var proposals: Array = reply.get("actionProposals", []) if typeof(reply.get("actionProposals")) == TYPE_ARRAY else []
	_check("the reply carries its Action as a proposal, not a queued order", proposals.size() == 1 and not reply.has("actionsSummary") and str(reply.get("id", "")).begins_with("advisor-reply-") and str((proposals[0] as Dictionary).get("operation", "")) == "create" if not proposals.is_empty() else false, JSON.stringify(proposals))
	_check("the projects receipt is on the reply", typeof(reply.get("projectsSummary")) == TYPE_ARRAY)
	var actions: Variant = await _doc("actions")
	_check("nothing is queued before Proceed", not JSON.stringify(actions).contains("Convene the budget cabinet"))
	var saved: Variant = await _doc("advisor")
	_check("the transcript was saved", typeof(saved) == TYPE_ARRAY and (saved as Array).size() == 2, str((saved as Array).size()) if typeof(saved) == TYPE_ARRAY else "none")
	_check("the proposal card names the Action and offers Discuss and Proceed", _find_text(panel, "Convene the budget cabinet") and _find_text(panel, "Proposed") and _labels_with(panel, "Proposed Action") and _find_button(panel, "Discuss") != null and _find_button(panel, "Proceed / Queue") != null)
	_conversation_look()
	await _shoot("advisor-04-receipts")
	var discuss := _find_button(panel, "Discuss")
	if discuss:
		panel._input.text = ""
		discuss.pressed.emit()
		await _frames(2)
		_check("Discuss puts the proposal in the composer and sends nothing", panel._input.text == "Let's discuss the proposed Action \"Convene the budget cabinet\" before I authorize it." and not panel._loading and panel.messages.size() == 2, panel._input.text)
		panel._input.text = "Keep it short."
		discuss.pressed.emit()
		await _frames(2)
		_check("Discuss keeps what was already typed", panel._input.text == "Keep it short.\n\nLet's discuss the proposed Action \"Convene the budget cabinet\" before I authorize it.", panel._input.text.replace("\n", "/"))
		panel._input.text = ""
		panel._resize_input()
		panel._update_send()
	var proceed := _find_button(panel, "Proceed / Queue")
	if proceed:
		await _scroll_to(proceed)
		await _shoot("advisor-04b-proposal")
		proceed.pressed.emit()
		_check("Proceed queues the Action", await _until(func() -> bool: return _find_text(panel, "Queued") and _receipt_status(1) == "queued", 20.0))
		await _frames(3)
		actions = await _doc("actions")
		_check("the Action is on the Actions board once", JSON.stringify(actions).count("Convene the budget cabinet") == 1, JSON.stringify(actions).left(300))
		saved = await _doc("advisor")
		var receipts: Variant = panel.messages[1].get("actionReceipts")
		_check("the receipt is kept on the reply and in the file", typeof(receipts) == TYPE_DICTIONARY and str(((receipts as Dictionary).get("proposal-0", {}) as Dictionary).get("status", "")) == "queued" and JSON.stringify(saved).contains("\"actionReceipts\""))
		_check("a queued card says the board took it and offers Discuss and Cancel", _find_text(panel, "Queued on the Actions board. It will resolve when game time advances.") and _find_button(panel, "Proceed / Queue") == null and _find_button(panel, "Discuss") != null and _find_button(panel, "Cancel") != null and _find_button(panel, "Open Actions") == null)
		var again: Dictionary = await main.engine.request("advisor.proceed", {"threadId": "chief", "messageId": str(panel.messages[1].get("id", "")), "proposalId": "proposal-0"})
		var again_result: Dictionary = again.get("result", {}) if again.get("ok", false) else {}
		_check("approving the same proposal twice queues it once", bool(again_result.get("ok", false)) and JSON.stringify(await _doc("actions")).count("Convene the budget cabinet") == 1, JSON.stringify(again_result))
		var queued_id := str((again_result.get("receipt", {}) as Dictionary).get("actionId", ""))
		var removal := {"role": "advisor", "id": "advisor-reply-removalcheck-0001", "text": "We could drop it.", "time": "2016-01-01", "actionProposals": [{"id": "proposal-0", "actionId": "action-advisor-reply-removalcheck-0001-0", "operation": "remove", "targetId": queued_id}]}
		var removal_views: Dictionary = (await main.engine.request("advisor.views", {"json": JSON.stringify([removal], "", false, true)})).get("result", {})
		panel.messages.append(removal)
		panel.views.append((removal_views.get("views", [{}]) as Array)[0])
		panel._render()
		await _wait(0.4)
		_check("a proposal to remove an order names the order, never its id", _labels_with(panel, "Remove proposed Action") and _labels_with(panel, "Existing Action: Convene the budget cabinet") and _find_button(panel, "Proceed / Remove") != null and not _labels_with(panel, queued_id))
		await _scroll_to(_find_button(panel, "Proceed / Remove"))
		await _shoot("advisor-04d-removal-proposal")
		panel.messages.pop_back()
		panel.views.pop_back()
		panel._render()
		await _frames(2)
		await _scroll_to(_find_button(panel, "Cancel"))
		await _shoot("advisor-04c-proposal-queued")
		await _stale_targets()
		await _cancel_and_requeue()
		await _receipts_kept()
	var chart := _find_chart(panel)
	_check("the chart is drawn natively", chart != null)
	if chart:
		await _scroll_to(chart)
		var motion := InputEventMouseMotion.new()
		var hit_found := false
		for hit in chart.get("_hits"):
			var entry: Dictionary = hit
			if str(entry["shape"]) == "rect" and int(entry["index"]) == 0 and int(entry["set"]) == 0:
				motion.position = (entry["rect"] as Rect2).get_center()
				hit_found = true
		if hit_found:
			chart._gui_input(motion)
			await _frames(3)
			_check("hovering a bar shows its tooltip", int(chart.get("_hover_index")) == 0)
			await _shoot("advisor-05-chart-tooltip")
	panel.scroll.scroll_vertical = 0
	await _frames(3)
	await _shoot("advisor-06-reply-top")

	_check("a queued proposal has no Open Actions", _find_button(panel, "Open Actions") == null)
	_check("Open Actions asks for the Actions panel", opened_actions == 1)
	var open_projects_button := _find_button(panel, "Open Projects")
	if open_projects_button:
		open_projects_button.pressed.emit()
	_check("Open Projects asks for the Projects panel", opened_projects == 1)

	var draft := _find_button(panel, "✉️ Draft to Germany")
	_check("the drafted letter has its button", draft != null)
	if draft:
		await _scroll_to(draft)
		draft.pressed.emit()
		await _frames(2)
		_check("the letter goes to Diplomacy, not sent", chats.size() == 1 and str(chats[0][0]) == "Germany" and str(chats[0][3]) == "private" and str(chats[0][1]).begins_with("Chancellor, France proposes"))
		_check("the letter carries its draft's own id", chats.size() == 1 and str(chats[0][2]).ends_with("#0") and str(chats[0][2]).begins_with("advisor-reply-"), str(chats[0][2]) if chats.size() == 1 else "")
		_check("the button says where it went", draft.text == "✓ In Diplomacy — press send there")
		panel._set_loading(true)
		panel._set_loading(false)
		await _frames(2)
		_check("the hand-off survives a re-render of the row", _find_button(panel, "✓ In Diplomacy — press send there") != null)
		await _shoot("advisor-07-draft-handed")
		await _wait(3.3)
		_check("the button comes back after three seconds", _find_button(panel, "✉️ Draft to Germany") != null)
		_check("a letter not yet sent says nothing of it", not _find_text(panel, "Already sent to Germany."))
		var letter := "Chancellor, France proposes that our finance ministers meet before the next summit to agree a common position on the fiscal rules."
		var draft_id := str(chats[0][2]) if chats.size() == 1 else ""
		await main.engine.request("chat.create", {"chat": {"id": "chat-same-words", "title": "Germany", "countries": [{"name": "Germany"}], "status": "open", "messages": [{"id": "m-same-1", "role": "user", "text": letter, "time": "2016-01-03"}]}})
		await panel._refresh_views()
		await _frames(3)
		_check("the same words sent without the draft never mark the letter sent", _sent_note().is_empty(), _sent_note())
		await main.engine.request("chat.create", {"chat": {"id": "chat-sent-germany", "title": "Germany", "countries": [{"name": "Germany"}], "status": "open", "messages": [{"id": "m-sent-1", "role": "user", "text": "Chancellor, an edited version of the letter on the fiscal rules.", "time": "2016-01-04", "fromDraft": draft_id}]}})
		await panel._refresh_views()
		await _frames(3)
		var note := _sent_note()
		_check("a letter sent from this draft, edited or not, says when it went", note.begins_with("Already sent to Germany on ") and _find_text(panel, note), note)
		await _shoot("advisor-07b-already-sent")

	var place := _find_button(panel, "📍 Place Brigade de Lorraine here")
	_check("the deployment has its button", place != null)
	if place:
		place.pressed.emit()
		_check("the unit is placed", await _until(func() -> bool: return _find_button(panel, "✓ Brigade de Lorraine placed") != null, 20.0))
		_check("the map is asked to fly there", focused.size() == 1 and is_equal_approx(float(focused[0][0]), 6.18) and is_equal_approx(float(focused[0][2]), 4.5))
		_check("the placement is marked on the message", JSON.stringify(panel.messages[1].get("placedDeployments", [])).contains("0"))
		await _scroll_to(_find_button(panel, "✓ Brigade de Lorraine placed"))
		await _shoot("advisor-08-placed")

	var skipped: Dictionary = await main.engine.request("skip", {"days": 7.0})
	_check("a week passes", skipped.get("ok", false), str(skipped.get("error", "")))
	await _wait(0.6)
	panel._input.text = "What should we table in the institution?"
	panel._update_send()
	panel._send_from_composer()
	_check("the second turn ends", await _until(func() -> bool: return not panel._loading and panel.messages.size() == 4, 90.0))
	await _wait(0.6)
	var second_question: Dictionary = panel.messages[2]
	_check("a question after a skip carries its catch-up", not str(second_question.get("catchUpLabel", "")).is_empty() and str(second_question.get("catchUp", "")).begins_with("[Since your last reply"), str(second_question.get("catchUpLabel", "")))
	var institution := _find_button(panel, "🏛️ Table proposal in european-union")
	_check("the institution draft has its button", institution != null)
	if institution:
		_check("the institution button names what it does", institution.tooltip_text == "Common fiscal rules")
		institution.pressed.emit()
		_check("the institution action answers", await _until(func() -> bool: return _find_button(panel, "Applying institution action…") == null, 20.0))
		await _frames(3)
		var settled := _find_button(panel, "✓ Table proposal in european-union") != null
		var why := _visible_problem(_find_button(panel, "🏛️ Table proposal in european-union").get_parent()) if not settled and _find_button(panel, "🏛️ Table proposal in european-union") else ""
		_check("it either lands or says why not", settled or not why.is_empty(), why)
		await _shoot("advisor-09-catch-up-and-institution")

	await panel.refresh()
	_check("refresh keeps the conversation", panel.messages.size() == 4)
	panel._input.text = "Is the fleet ready?"
	panel._input.grab_focus()
	panel._input.set_caret_column(panel._input.text.length())
	await _frames(2)
	_press_enter(true)
	await _frames(3)
	_check("Shift+Enter starts a new line and sends nothing", panel._input.text.contains("\n") and not panel._loading, panel._input.text.replace("\n", "/"))
	panel._input.text = "Is the fleet ready?"
	panel._input.set_caret_column(panel._input.text.length())
	_press_enter(false)
	await _frames(3)
	_check("Enter sends and empties the composer", panel._input.text.is_empty() and panel._turn_in_flight, panel._input.text.replace("\n", "/"))
	_check("a failing turn ends", await _until(func() -> bool: return not panel._loading and panel.messages.size() == 6, 90.0))
	await _wait(0.6)
	var failed: Dictionary = panel.messages[panel.messages.size() - 1]
	_check("the failure is an error message", str(failed.get("role", "")) == "error", str(failed.get("text", "")))
	var errors := _bubbles("error")
	var error_style: StyleBoxFlat = (errors[errors.size() - 1] as PanelContainer).get_theme_stylebox("panel") as StyleBoxFlat if not errors.is_empty() else null
	_check("an error keeps its own treatment: a red rail, a faint red ground, the full width", error_style != null and error_style.border_width_left == 2 and error_style.border_color == Color("#d78686") and error_style.bg_color.r > error_style.bg_color.b and absf((errors[errors.size() - 1] as Control).size.x - panel._list_width()) < 2.0 and _labels_with(panel, " Error"))
	var saved_after_error: Variant = await _doc("advisor")
	_check("the error is saved with the transcript", typeof(saved_after_error) == TYPE_ARRAY and (saved_after_error as Array).size() == 6)
	var report := _find_button(panel, "💾 Save logging file")
	_check("the error offers its report button with the released tooltip", report != null and not report.disabled and report.tooltip_text == AdvisorPanel.SAVE_TIP)
	await _shoot("advisor-10-error")
	if report:
		var downloads := OS.get_environment("OH_NATIVE_DOWNLOADS")
		report.pressed.emit()
		_check("the report saves the log", await _until(func() -> bool: return _find_button(panel, "✓ Saved — attach the file to your report") != null, 30.0))
		var logs: Array = []
		if not downloads.is_empty():
			for file in DirAccess.get_files_at(downloads):
				if file.ends_with("advisor-error.txt"):
					logs.append(file)
		_check("the log file lands in the downloads folder", downloads.is_empty() or logs.size() == 1, str(logs))
		await _shoot("advisor-10b-report-saved")
		_check("the button returns to its label", await _until(func() -> bool: return _find_button(panel, "💾 Save logging file") != null, 10.0))
	var retry := _find_button(panel, "Retry")
	_check("Retry is offered on the last error", retry != null)
	if retry:
		retry.pressed.emit()
		_check("Retry says it is retrying", _find_button(panel, "Retrying…") != null)
		await _frames(3)
		await _shoot("advisor-11-retrying")
		_check("the retry ends", await _until(func() -> bool: return not panel._loading, 90.0))
		await _wait(0.4)
		_check("a retry replaces the error rather than asking twice", panel.messages.size() == 6 and str(panel.messages[4].get("role", "")) == "user" and str(panel.messages[5].get("role", "")) == "error")

	var with_details := {"role": "error", "text": "The provider answered 503: the model is overloaded.", "time": "2016-01-08", "diagnostics": {"Provider": "Gemini", "Status": 503, "Finish reason": "", "Frames": 0}}
	var computed: Dictionary = (await main.engine.request("advisor.views", {"json": JSON.stringify([with_details], "", false, true)})).get("result", {})
	panel.messages.append(with_details)
	panel.views.append((computed.get("views", [{}]) as Array)[0])
	panel._render()
	await _wait(0.4)
	var details := _find_button(panel, "Show details")
	_check("an error with diagnostics offers its details", details != null)
	if details:
		details.pressed.emit()
		await _frames(3)
		_check("the details open with the privacy note", _find_button(panel, "Hide details") != null and _find_text(panel, "No API key or endpoint is included. The model's own output is, so this may quote your campaign."))
		panel._set_loading(true)
		panel._set_loading(false)
		await _frames(3)
		_check("open details stay open when the row is drawn again", _find_button(panel, "Hide details") != null)
		panel.scroll.scroll_vertical = int(panel.scroll.get_v_scroll_bar().max_value)
		await _frames(3)
		await _shoot("advisor-12-error-details")
	panel.messages.pop_back()
	panel.views.pop_back()
	panel.messages.append({"role": "notice", "id": "notice-ui-check", "time": "2016-01-08", "reportId": "report-ui-check", "eventId": "", "channel": "diplomacy", "from": "Germany"})
	panel.views.append({"hidden": false, "title": "Berlin on the fiscal rules", "how": "from Germany, filed in our correspondence with them", "body": "Berlin, 8 January\n\nThe Chancellor welcomes the French proposal and asks that the finance ministers meet in Brussels before the summit.", "date": "Jan 8, 2016"})
	panel._render()
	await _wait(0.4)
	var read_it := _find_button(panel, "Read it")
	_check("a paper notice offers Read it", read_it != null)
	if read_it:
		read_it.pressed.emit()
		await _frames(3)
		_check("Read it opens the paper and turns into Put it away", read_it.text == "Put it away")
		var notices := _bubbles("notice")
		var notice_style: StyleBoxFlat = (notices[0] as PanelContainer).get_theme_stylebox("panel") as StyleBoxFlat if not notices.is_empty() else null
		_check("a paper notice keeps its own amber rail across the width", notice_style != null and notice_style.border_color == Color("#be9d60") and notice_style.border_width_left == 2 and absf((notices[0] as Control).size.x - panel._list_width()) < 2.0)
		panel.scroll.scroll_vertical = int(panel.scroll.get_v_scroll_bar().max_value)
		await _frames(3)
		await _shoot("advisor-13-paper-notice")
	panel.messages.pop_back()
	panel.views.pop_back()
	panel._render()

	var broken := [
		{"role": "advisor", "text": "I put what I could on the board.", "time": "2016-01-08", "projectsProblem": "unusable", "projectsDetail": "The projects block was not valid JSON."},
		{"role": "advisor", "text": "Here is the rest.", "time": "2016-01-09", "projectsProblem": "partial", "projectsDetail": "2 entries were skipped.", "projectsExcerpt": "[{\"title\": \"Energy hub\""},
	]
	var broken_views: Dictionary = (await main.engine.request("advisor.views", {"json": JSON.stringify(broken, "", false, true)})).get("result", {})
	for index in range(broken.size()):
		panel.messages.append(broken[index])
		panel.views.append((broken_views.get("views", [{}, {}]) as Array)[index])
	panel._render()
	await _wait(0.6)
	var retries := _find_all_buttons(panel, "Retry missing entries", [])
	_check("only the newest reply with a broken board offers Retry missing entries", retries.size() == 1 and _find_all_buttons(panel, "Ask for the next batch", []).is_empty(), str(retries.size()))
	if retries.size() == 1:
		panel._input.text = ""
		(retries[0] as Button).pressed.emit()
		await _frames(2)
		_check("Retry missing entries asks only for what the last reply lost", panel._input.text == "Recover only the specific Project operations missing from your immediately previous reply. Its Projects block was malformed or incomplete; this is not a request to backfill history or open new programmes. Skip entries already on the board, and do not turn old reviews, agreements or frameworks into new active projects. Send at most ten concise entries. If you cannot identify exactly what was missed, tell me and add nothing." and not panel._loading, panel._input.text.left(60))
		panel.scroll.scroll_vertical = int(panel.scroll.get_v_scroll_bar().max_value)
		await _frames(3)
		await _shoot("advisor-13b-retry-missing-entries")
		panel._input.text = ""
		panel._resize_input()
		panel._update_send()
	panel.messages.append({"role": "user", "text": "Thanks.", "time": "2016-01-09"})
	panel.views.append({})
	panel._render()
	await _wait(0.4)
	_check("a newer message takes the retry off older replies", _find_all_buttons(panel, "Retry missing entries", []).is_empty())
	for index in range(3):
		panel.messages.pop_back()
		panel.views.pop_back()
	panel._render()

	var sample_text := "# Briefing\nA line with `inline code`, ~~struck~~ words and a [link](https://example.org).\n\n### Steps\n1. First step\n2. Second step\n   - nested point\n- [x] done item\n- [ ] open item\n\n#### Small label\n```\ncode block line\n```\n---\nAfter the rule.\n```chart\n{\"type\":\"line\",\"data\":{\"labels\":[\"Jan\",\"Feb\",\"Mar\",\"Apr\",\"May\"],\"datasets\":[{\"label\":\"Approval\",\"data\":[41,44,39,47,52]}]},\"options\":{\"unit\":\"percent\"}}\n```"
	var pie_text := "Where the budget goes:\n```chart\n{\"type\":\"doughnut\",\"data\":{\"labels\":[\"Defence\",\"Health\",\"Schools\",\"Debt\"],\"datasets\":[{\"label\":\"Share\",\"data\":[18,34,22,26]}]}}\n```"
	var samples := [{"role": "advisor", "text": sample_text, "time": "2016-01-08"}, {"role": "advisor", "text": pie_text, "time": "2016-01-08"}]
	var sample_views: Dictionary = (await main.engine.request("advisor.views", {"json": JSON.stringify(samples, "", false, true)})).get("result", {})
	for index in range(samples.size()):
		panel.messages.append(samples[index])
		panel.views.append((sample_views.get("views", [{}, {}]) as Array)[index])
	panel._render()
	await _wait(1.4)
	var line_chart := _find_chart(panel)
	_check("a line chart and a doughnut are drawn too", line_chart != null)
	panel.scroll.scroll_vertical = int(panel.scroll.get_v_scroll_bar().max_value) - 1130
	await _frames(3)
	await _shoot("advisor-14-markdown-and-line-chart")
	panel.scroll.scroll_vertical = int(panel.scroll.get_v_scroll_bar().max_value)
	await _wait(1.2)
	await _shoot("advisor-15-doughnut")
	panel.messages.pop_back()
	panel.views.pop_back()
	panel.messages.pop_back()
	panel.views.pop_back()
	panel._render()

	var bars_text := "Where the money goes:\n```chart\n{\"type\":\"bar\",\"data\":{\"labels\":[\"Army\",\"Navy\",\"Air force\"],\"datasets\":[{\"label\":\"Budget\",\"data\":[42,27,31],\"backgroundColor\":[\"#34d399\",\"#f472b6\",\"#fbbf24\"]}]},\"options\":{\"indexAxis\":\"y\",\"plugins\":{\"title\":{\"display\":true,\"text\":\"Defence budget\"}},\"scales\":{\"y\":{\"title\":{\"display\":true,\"text\":\"Branch\"}}}}}\n```"
	var line_text := "Approval since the election:\n```chart\n{\"type\":\"line\",\"data\":{\"labels\":[\"Jan\",\"Feb\",\"Mar\",\"Apr\"],\"datasets\":[{\"label\":\"Approval\",\"data\":[41,44,39,47],\"fill\":true,\"tension\":0,\"borderDash\":[6,4],\"pointRadius\":0}]},\"options\":{\"plugins\":{\"subtitle\":{\"display\":true,\"text\":\"Monthly polls\"}},\"scales\":{\"y\":{\"min\":0,\"max\":100,\"title\":{\"display\":true,\"text\":\"Per cent\"}},\"x\":{\"title\":{\"display\":true,\"text\":\"Month\"}}}}}\n```"
	var picture_text := "Our crest: ![Crest](/icon-192.png \"The crest\") and a seal ![Seal](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==). A stranger's ![Remote crest](https://example.org/crest.png) and ![](/api/library) stay links."
	var option_samples := [{"role": "advisor", "text": bars_text, "time": "2016-01-08"}, {"role": "advisor", "text": line_text, "time": "2016-01-08"}, {"role": "advisor", "text": picture_text, "time": "2016-01-08"}]
	var option_views: Dictionary = (await main.engine.request("advisor.views", {"json": JSON.stringify(option_samples, "", false, true)})).get("result", {})
	for index in range(option_samples.size()):
		panel.messages.append(option_samples[index])
		panel.views.append((option_views.get("views", [{}, {}, {}]) as Array)[index])
	panel._render()
	await _wait(1.4)
	var charts := _find_charts(panel)
	var bars_chart: Control = charts[charts.size() - 2] if charts.size() >= 2 else null
	var line_chart_2: Control = charts[charts.size() - 1] if charts.size() >= 2 else null
	_check("charts with options beyond the unit are drawn", bars_chart != null and line_chart_2 != null)
	if bars_chart and line_chart_2:
		await _scroll_to(bars_chart)
		await _wait(1.2)
		var bar_hits: Array = bars_chart.get("_hits")
		var colours: Array = []
		var heights: Array = []
		for hit in bar_hits:
			colours.append(((hit as Dictionary)["color"] as Color).to_html(false))
			heights.append(snappedf(((hit as Dictionary)["rect"] as Rect2).size.y, 0.1))
		_check("a bar per label, each in its own colour", colours == ["34d399", "f472b6", "fbbf24"], str(colours))
		_check("indexAxis y lays the bars on their side", bar_hits.size() == 3 and heights[0] == heights[1] and ((bar_hits[0] as Dictionary)["rect"] as Rect2).size.x > ((bar_hits[1] as Dictionary)["rect"] as Rect2).size.x, str(heights))
		_check("the chart title and the axis title are read", not (bars_chart.call("_box", "title") as Dictionary).is_empty() and (bars_chart.call("_axis", "y") as Dictionary)["title"] == PackedStringArray(["Branch"]))
		if not bar_hits.is_empty():
			var bar_motion := InputEventMouseMotion.new()
			bar_motion.position = ((bar_hits[0] as Dictionary)["rect"] as Rect2).get_center()
			bars_chart._gui_input(bar_motion)
		await _frames(3)
		await _shoot("advisor-15b-horizontal-bars")
		await _scroll_to(line_chart_2)
		await _wait(1.2)
		var y_ticks: Array = line_chart_2.call("_ticks", line_chart_2.call("_axis", "y"), Vector2(0, 100), 130.0, false)
		_check("a y scale with min and max runs from 0 to 100", not y_ticks.is_empty() and float(y_ticks[0]) == 0.0 and float(y_ticks[y_ticks.size() - 1]) == 100.0, str(y_ticks))
		var line_series: Dictionary = (line_chart_2.get("series") as Array)[0]
		_check("the line keeps its fill, straight segments, dashes and hidden points", str(line_series.get("fill", "")) == "origin" and float(line_series.get("tension", -1.0)) == 0.0 and (line_series.get("dash", []) as Array).size() == 2 and float((line_series.get("point_radius", [3]) as Array)[0]) == 0.0)
		await _shoot("advisor-15c-line-options")
	var picture_label: RichTextLabel = _find_pictured(panel)
	_check("a reply with pictures fills its paragraph with them", picture_label != null)
	await _until(func() -> bool: return AdvisorPanel._pictures.get("/icon-192.png") is Texture2D, 15.0)
	await _wait(0.4)
	_check("a picture from the game's own address is drawn", AdvisorPanel._pictures.get("/icon-192.png") is Texture2D)
	_check("a data: picture is drawn", AdvisorPanel._pictures.keys().any(func(key: Variant) -> bool: return str(key).begins_with("data:image/png") and AdvisorPanel._pictures[key] is Texture2D))
	_check("pictures from elsewhere and from the API stay links, as React keeps them", picture_label != null and picture_label.get_parsed_text().contains("Remote crest") and picture_label.get_parsed_text().contains("/api/library") and not AdvisorPanel._pictures.has("/api/library"))
	if picture_label:
		await _scroll_to(picture_label)
		await _wait(0.3)
	await _shoot("advisor-15d-pictures")
	for index in range(option_samples.size()):
		panel.messages.pop_back()
		panel.views.pop_back()
	panel._render()

	panel._load_failed = true
	panel._render_strip()
	await _wait(0.3)
	await _shoot("advisor-16-load-failed-strip")
	panel._load_failed = false
	panel._render_strip()

	var viewport_width := panel.get_viewport_rect().size.x
	var press := InputEventMouseButton.new()
	press.button_index = MOUSE_BUTTON_LEFT
	press.pressed = true
	panel._on_handle_input(press)
	var drag := InputEventMouseMotion.new()
	drag.global_position = Vector2(viewport_width - 520.0, 300.0)
	panel._on_handle_input(drag)
	var release := InputEventMouseButton.new()
	release.button_index = MOUSE_BUTTON_LEFT
	release.pressed = false
	panel._on_handle_input(release)
	await _wait(0.5)
	_check("dragging the left edge resizes the drawer", is_equal_approx(panel.current_width(), 520.0) and is_equal_approx(panel.offset_left, -520.0), str(panel.current_width()))
	_check("the HUD is told the new width", not widths.is_empty() and is_equal_approx(float(widths[widths.size() - 1]), 520.0))
	var asked_width := panel.current_width()
	panel._apply_width(1100.0, false)
	await _frames(6)
	panel._apply_width(asked_width, false)
	await _frames(6)
	_check("a widened drawer comes back as narrow as it is asked to be", is_equal_approx(panel.size.x, asked_width), "%s of %s" % [panel.size.x, asked_width])
	var stored_width: Dictionary = await main.engine.request("advisor.width")
	_check("the width is remembered when the drag ends", is_equal_approx(float(stored_width.get("result", 0)), 520.0))
	panel._apply_width(5000.0)
	_check("the drawer is no wider than the window less 376", is_equal_approx(panel.current_width(), viewport_width - 376.0), str(panel.current_width()))
	panel._apply_width(100.0)
	_check("the drawer is no narrower than 280", is_equal_approx(panel.current_width(), 280.0))
	panel._apply_width(520.0)
	panel.scroll.scroll_vertical = 0
	await _frames(3)
	await _shoot("advisor-17-wide")
	panel._apply_width(320.0)
	panel._save_width()

	var long: Array = panel.messages.duplicate(true)
	for index in range(14):
		long.append({"role": "user" if index % 2 == 0 else "advisor", "text": "Filler message %d." % index, "time": "2016-01-08"})
	var hidden: int = min(long.size() - 12, 20)
	var earlier_text := "Show %d earlier messages" % hidden
	await main.engine.request("advisor.save", {"json": JSON.stringify(long, "", false, true)})
	var second := AdvisorPanel.new()
	main.hud.add_child(second)
	second.setup(main.engine, {})
	panel.close()
	second.open()
	await _until(func() -> bool: return second._has_bootstrapped, 20.0)
	await _wait(0.6)
	_check("a long conversation shows its last twelve", _find_button(second, earlier_text) != null, earlier_text)
	second.scroll.scroll_vertical = 0
	await _frames(3)
	await _shoot("advisor-18-render-window")
	var earlier := _find_button(second, earlier_text)
	if earlier:
		earlier.pressed.emit()
		await _frames(3)
		_check("Show earlier brings the rest", _find_button(second, earlier_text) == null and second.messages.size() == long.size())
	second.close()
	await _wait(0.5)
	_check("closing slides the drawer back off the edge", is_equal_approx(second.offset_left, 0.0))
	second.queue_free()
	panel.open()
	await _wait(0.5)

	panel._on_clear_pressed()
	await _wait(1.0)
	var cleared: Variant = await _doc("advisor")
	_check("Clear chat empties the conversation and the file", panel.messages.is_empty() and typeof(cleared) == TYPE_ARRAY and (cleared as Array).is_empty())
	await _shoot("advisor-19-cleared")
	await _public_statement()
	await _microphone()
	await _contacts()
	_say("%d failures" % failures.size())
	_finish(0 if failures.is_empty() else 1)


func _rich_texts(node: Node) -> PackedStringArray:
	var out: PackedStringArray = []
	if node is RichTextLabel and (node as RichTextLabel).is_visible_in_tree():
		out.append((node as RichTextLabel).get_parsed_text())
	for child in node.get_children():
		out.append_array(_rich_texts(child))
	return out


func _budget_orders() -> int:
	return JSON.stringify(await _doc("actions")).count("Convene the budget cabinet")


func _saved_receipt(message_id: String) -> String:
	var saved: Variant = await _doc("advisor")
	if typeof(saved) != TYPE_ARRAY:
		return ""
	for entry in saved:
		if typeof(entry) == TYPE_DICTIONARY and str((entry as Dictionary).get("id", "")) == message_id:
			var receipts: Variant = (entry as Dictionary).get("actionReceipts")
			if typeof(receipts) == TYPE_DICTIONARY:
				return str(((receipts as Dictionary).get("proposal-0", {}) as Dictionary).get("status", ""))
	return ""


func _stale_targets() -> void:
	await main.engine.request("actions.testSeed", {"actions": [{"id": "action-done-stalecheck-0001", "title": "Hold the budget summit", "text": "Hold the budget summit", "kind": "action", "source": "player", "status": "resolved"}]})
	var missing := {"role": "advisor", "id": "advisor-reply-stalecheck-0001", "text": "We could widen it.", "time": "2016-01-01", "actionProposals": [{"id": "proposal-0", "actionId": "action-advisor-reply-stalecheck-0001-0", "operation": "edit", "targetId": "action-gone-stalecheck-0001", "title": "Widen the budget talks", "text": "Widen the budget talks"}]}
	var resolved := {"role": "advisor", "id": "advisor-reply-stalecheck-0002", "text": "We could revisit it.", "time": "2016-01-01", "actionProposals": [{"id": "proposal-0", "actionId": "action-advisor-reply-stalecheck-0002-0", "operation": "edit", "targetId": "action-done-stalecheck-0001", "title": "Reopen the budget summit", "text": "Reopen the budget summit"}]}
	var reply: Dictionary = (await main.engine.request("advisor.views", {"json": JSON.stringify([missing, resolved], "", false, true)})).get("result", {})
	var stale_views: Array = reply.get("views", [{}, {}])
	_check("an edit of a missing order reads Target unavailable, of a resolved one Target resolved", str(((stale_views[0] as Dictionary).get("proposalStates", {}) as Dictionary).get("proposal-0", "")) == "target-unavailable" and str(((stale_views[1] as Dictionary).get("proposalStates", {}) as Dictionary).get("proposal-0", "")) == "target-resolved", JSON.stringify(stale_views).left(300))
	panel.messages.append(missing)
	panel.views.append(stale_views[0])
	panel.messages.append(resolved)
	panel.views.append(stale_views[1])
	panel._render()
	await _wait(0.4)
	_check("a stale edit has no Proceed, says so, and offers Discuss and Open Actions", _find_text(panel, "Target unavailable") and _find_text(panel, "Target resolved") and _find_button(panel, "Proceed / Queue") == null and _count_buttons(panel, "Open Actions") == 2 and _labels_with(panel, "The referenced Action is no longer queued. Discuss a new Action if further work is needed."))
	await _scroll_to(_find_button(panel, "Open Actions"))
	await _shoot("advisor-04f-stale-targets")
	var stale_open := _find_button(panel, "Open Actions")
	if stale_open:
		stale_open.pressed.emit()
	panel._input.text = ""
	panel._discuss_action(missing["actionProposals"][0], true)
	await _frames(2)
	_check("Discuss on a stale edit asks for a new Action instead", panel._input.text == "Assess whether any separate new work is actually needed concerning \"Widen the budget talks\". If so, propose a fresh Action for my review. Do not reuse an old order ID or treat an Action's normal resolution as a system failure.", panel._input.text)
	panel._input.text = ""
	panel._resize_input()
	panel._update_send()
	panel.messages.pop_back()
	panel.views.pop_back()
	panel.messages.pop_back()
	panel.views.pop_back()
	panel._render()
	await _frames(2)


func _cancel_and_requeue() -> void:
	var reply_id := str(panel.messages[1].get("id", ""))
	var cancel := _find_button(panel, "Cancel")
	_check("the queued card has its Cancel", cancel != null)
	if cancel == null:
		return
	cancel.pressed.emit()
	_check("Cancel takes the Action off the board", await _until(func() -> bool: return _find_text(panel, "Cancelled"), 20.0))
	await _frames(3)
	var got_0: Variant = await _budget_orders()
	var got_1: Variant = await _saved_receipt(reply_id)
	_check("the cancelled order is gone and its receipt says cancelled", got_0 == 0 and got_1 == "cancelled")
	_check("a cancelled card can be queued again", _find_button(panel, "Proceed / Queue") != null and _find_button(panel, "Discuss") != null and _find_button(panel, "Cancel") == null)
	await _scroll_to(_find_button(panel, "Proceed / Queue"))
	await _shoot("advisor-04e-proposal-cancelled")
	_find_button(panel, "Proceed / Queue").pressed.emit()
	_check("Proceed queues it again", await _until(func() -> bool: return _find_text(panel, "Queued") and _receipt_status(1) == "queued", 20.0))
	await _frames(3)
	var got_2: Variant = await _budget_orders()
	var got_3: Variant = await _saved_receipt(reply_id)
	_check("the requeued order keeps its id and is on the board once", got_2 == 1 and got_3 == "queued")
	panel._input.text = ""
	_find_button(panel, "Discuss").pressed.emit()
	_check("Discuss on a queued Action cancels it first", await _until(func() -> bool: return _find_text(panel, "Cancelled") and not panel._input.text.is_empty(), 20.0), "%s | %s | %s" % [panel._input.text, JSON.stringify(panel.views[1].get("proposalStates", {})), " / ".join(PackedStringArray(Array(_rich_texts(panel)).filter(func(t: String) -> bool: return t.contains("Action") or t.contains("busy"))))])
	await _frames(3)
	var got_4: Variant = await _budget_orders()
	_check("then puts it in the composer", panel._input.text == "Let's discuss the proposed Action \"Convene the budget cabinet\" before I authorize it." and got_4 == 0, panel._input.text)
	panel._input.text = ""
	panel._resize_input()
	panel._update_send()
	_find_button(panel, "Proceed / Queue").pressed.emit()
	await _until(func() -> bool: return _find_text(panel, "Queued"), 20.0)
	await _frames(3)
	var refused: Dictionary = await main.engine.request("advisor.cancel", {"threadId": "chief", "messageId": reply_id, "proposalId": "proposal-9"})
	var got_5: Variant = await _budget_orders()
	_check("a cancel of a proposal that is not there changes nothing", not bool((refused.get("result", {}) as Dictionary).get("ok", true)) and got_5 == 1)


func _receipts_kept() -> void:
	var reply_id := str(panel.messages[1].get("id", ""))
	var stale: Array = []
	for message in panel.messages:
		var copy: Dictionary = (message as Dictionary).duplicate(true)
		copy.erase("actionReceipts")
		stale.append(copy)
	var saved: Dictionary = await main.engine.request("advisor.save", {"json": JSON.stringify(stale, "", false, true), "threadId": "chief"})
	var got_6: Variant = await _saved_receipt(reply_id)
	_check("a stale save without the receipt keeps it", bool((saved.get("result", {}) as Dictionary).get("saved", false)) and got_6 == "queued", JSON.stringify(saved))
	saved = await main.engine.request("advisor.save", {"json": JSON.stringify([stale[0]], "", false, true), "threadId": "chief"})
	var got_7: Variant = await _saved_receipt(reply_id)
	_check("a stale save that leaves the reply out keeps it", bool((saved.get("result", {}) as Dictionary).get("saved", false)) and got_7 == "queued")
	var forged: Array = []
	for message in panel.messages:
		forged.append((message as Dictionary).duplicate(true))
	(forged[1] as Dictionary)["actionReceipts"] = {"proposal-0": {"status": "queued", "actionId": "x"}, "proposal-7": {"status": "queued", "actionId": "action-advisor-reply-forged-0001-7"}}
	saved = await main.engine.request("advisor.save", {"json": JSON.stringify(forged, "", false, true), "threadId": "chief"})
	var got_8: Variant = await _saved_receipt(reply_id)
	var after_forged := JSON.stringify(await _doc("advisor"))
	_check("a conversation save drops a forged receipt and keeps saving", bool((saved.get("result", {}) as Dictionary).get("saved", false)) and got_8 == "queued" and not after_forged.contains("action-advisor-reply-forged-0001-7"), JSON.stringify(saved))
	saved = await main.engine.request("advisor.save", {"json": JSON.stringify(panel.messages, "", false, true), "threadId": "chief"})
	_check("the conversation saves again as it is", bool((saved.get("result", {}) as Dictionary).get("saved", false)))


func _public_card(node: Node) -> Control:
	for found in node.find_children("*", "PanelContainer", true, false):
		if (found as Control).has_meta("public_statement") and (found as Control).visible:
			return found
	return null


func _public_statement() -> void:
	var statement := {"title": "A message to the nation", "body": "Our government will hold steady through the winter.\nEvery household will be heard.", "audience": {"kind": "domestic", "target": ""}}
	var fence := "I prepared the address.\n\n```publicstatement\n" + JSON.stringify([statement]) + "\n```"
	var transcript := [
		{"id": "user-public-0001", "role": "user", "text": "Draft an address to the nation.", "time": "2016-01-01"},
		{"id": "advisor-public-0001", "role": "advisor", "text": fence, "time": "2016-01-01"},
	]
	await main.engine.request("advisor.save", {"json": JSON.stringify(transcript, "", false, true), "threadId": "chief"})
	var fresh := AdvisorPanel.new()
	main.hud.add_child(fresh)
	fresh.setup(main.engine, {})
	panel.close()
	fresh.open()
	await _until(func() -> bool: return fresh._has_bootstrapped, 20.0)
	await _until(func() -> bool: return _public_card(fresh) != null, 15.0)
	await _wait(0.4)
	var card := _public_card(fresh)
	_check("an advisor's public statement draft is a card under its reply", card != null and _labels_with(card, "Proposed public address") and _labels_with(card, "A message to the nation") and not _labels_with(fresh, "```publicstatement"))
	if card == null:
		fresh.queue_free()
		panel.open()
		return
	_check("the card names its issuer and audience and asks for authority first", _labels_with(card, "Audience: Domestic public") and _find_button(card, "Edit statement") != null and _find_button(card, "Publish address") != null and _find_button(card, "Publish address").disabled)
	fresh.scroll.ensure_control_visible(card)
	await _frames(3)
	await _shoot("advisor-20-public-statement")
	await main.engine.request("turn.seen", {"through": 999})
	var authorize: CheckBox = null
	for found in card.find_children("*", "CheckBox", true, false):
		authorize = found
	authorize.button_pressed = true
	await _until(func() -> bool: return _find_button(_public_card(fresh), "Publish address") != null and not _find_button(_public_card(fresh), "Publish address").disabled, 10.0)
	card = _public_card(fresh)
	_check("authorising the exact wording lets it be published", _find_button(card, "Publish address") != null and not _find_button(card, "Publish address").disabled)
	if _find_button(card, "Publish address") == null or _find_button(card, "Publish address").disabled:
		fresh.queue_free()
		panel.open()
		return
	_find_button(card, "Publish address").pressed.emit()
	await _until(func() -> bool: return _public_card(fresh) != null and _labels_with(_public_card(fresh), "Published public statement"), 15.0)
	await _wait(0.3)
	card = _public_card(fresh)
	_check("a published statement says so and is kept in Events", card != null and _labels_with(card, "Published public statement") and _labels_with(card, "Published in your campaign's Events record.") and JSON.stringify(await _doc("events")).contains("event-publication-advisor-public-0001:public:0"))
	fresh.scroll.ensure_control_visible(card)
	await _frames(3)
	await _shoot("advisor-21-public-published")
	_find_button(card, "Withdraw publication").pressed.emit()
	await _frames(3)
	card = _public_card(fresh)
	_check("withdrawing asks again", _find_button(card, "Confirm withdraw") != null and _find_button(card, "Keep published") != null)
	_find_button(card, "Confirm withdraw").pressed.emit()
	await _until(func() -> bool: return _public_card(fresh) != null and _labels_with(_public_card(fresh), "Cancelled public statement"), 15.0)
	card = _public_card(fresh)
	_check("a withdrawn statement leaves Events before time moves", card != null and _labels_with(card, "Publication withdrawn before time advanced.") and not JSON.stringify(await _doc("events")).contains("event-publication-advisor-public-0001"))
	fresh.scroll.ensure_control_visible(card)
	await _frames(3)
	await _shoot("advisor-22-public-withdrawn")
	fresh.close()
	await _wait(0.4)
	fresh.queue_free()
	panel.open()
	await _wait(0.4)


func _tone(seconds: float, amplitude: float, hertz: float) -> PackedFloat32Array:
	var samples := PackedFloat32Array()
	var count := int(seconds * AdvisorMic.SAMPLE_RATE)
	samples.resize(count)
	for index in range(count):
		samples[index] = amplitude * (sin(TAU * hertz * index / AdvisorMic.SAMPLE_RATE) if hertz > 0.0 else randf_range(-1.0, 1.0))
	return samples


func _feed_live(mic: AdvisorMic, seconds: float, amplitude: float, hertz: float) -> void:
	var blocks := int(round(seconds * 10.0))
	for index in range(blocks):
		mic.feed(_tone(0.1, amplitude, hertz))
		await _wait(0.1)


func _microphone() -> void:
	var mic: AdvisorMic = panel._mic
	mic.capture_microphone = false
	await mic.probe()
	await _frames(3)
	_check("the microphone sits inside the empty box, right of the text", mic.visible and mic.get_parent().get_parent() == panel._field and mic.get_index() == 1, "%s %s" % [mic.visible, mic.speech_engine])
	_check("the microphone is 2rem round and says what it does", mic.button().size.is_equal_approx(Vector2(32, 32)) and mic.button().tooltip_text == "Speak to the advisor", str(mic.button().size))
	_check("the box has no placeholder", panel._input.placeholder_text.is_empty(), panel._input.placeholder_text)
	await _shoot("advisor-20-mic-idle")
	panel._input.text = "Is the fleet ready?"
	panel._input.text_changed.emit()
	await _frames(2)
	_check("typed words take the microphone's place", not mic.visible)
	panel._input.text = ""
	panel._input.text_changed.emit()
	await _frames(2)
	_check("an empty box brings the microphone back", mic.visible)
	mic.press()
	_check("the system's recogniser is tried first and, missing, the press asks for Whisper", await _until(func() -> bool: return mic.phase == "asking", 10.0), mic.phase)
	var prompt := mic.note_text()
	_check("the prompt names the model and its size, with no reason when there is no system program", prompt == "Speech is recognised on this device. It needs a one-time download of the Whisper base model (80 MB).", prompt)
	_check("the prompt offers Cancel and Download", _find_button(mic.note(), "Cancel") != null and _find_button(mic.note(), "Download") != null)
	await _shoot("advisor-21-mic-download-prompt")
	_find_button(mic.note(), "Cancel").pressed.emit()
	await _frames(2)
	_check("Cancel closes the prompt", mic.phase == "idle" and mic.note() == null)
	mic.press()
	await _until(func() -> bool: return mic.phase == "asking", 10.0)
	_find_button(mic.note(), "Download").pressed.emit()
	_check("Download shows the progress", await _until(func() -> bool: return mic.phase == "downloading" and mic.progress > 0, 5.0), "%s %d" % [mic.phase, mic.progress])
	await _shoot("advisor-22-mic-downloading")
	_check("once downloaded it listens", await _until(func() -> bool: return mic.phase == "listening", 15.0), mic.phase)
	await _frames(3)
	_check("listening: the note says when it sends, the button stops", mic.note_text() == "Listening. It sends after 3 seconds of silence." and mic.button().tooltip_text == "Stop listening", mic.note_text())
	await _shoot("advisor-23-mic-listening")
	var asked := panel.messages.size()
	await _feed_live(mic, 1.0, 0.002, 0.0)
	await _feed_live(mic, 2.0, 0.2, 220.0)
	var quiet_from := Time.get_ticks_msec()
	var sent: Array = [0]
	var on_send := func(_text: String) -> void: sent[0] = Time.get_ticks_msec()
	mic.send_requested.connect(on_send)
	var heard_live := false
	while Time.get_ticks_msec() - quiet_from < 8000 and int(sent[0]) == 0:
		mic.feed(_tone(0.1, 0.002, 0.0))
		await _wait(0.1)
		if not heard_live and panel._input.text == "Hold the northern line":
			heard_live = true
	mic.send_requested.disconnect(on_send)
	var waited := (int(sent[0]) - quiet_from) / 1000.0
	await _until(func() -> bool: return panel.messages.size() > asked, 20.0)
	_check("what is heard appears in the box before it sends", heard_live)
	_check("three seconds of silence send it", int(sent[0]) > 0 and waited >= 2.9 and waited <= 4.0, "%.2f s" % waited)
	_check("it goes through the Advisor's own Send", panel.messages.size() > asked and str(panel.messages[asked].get("text", "")) == "Hold the northern line")
	_check("the box is empty again after the send", panel._input.text.is_empty())
	await _until(func() -> bool: return not panel._loading, 60.0)
	await _wait(0.5)
	panel._input.text = "About the fleet,"
	panel._update_send()
	mic.press()
	await _until(func() -> bool: return mic.phase == "listening", 10.0)
	await _feed_live(mic, 1.0, 0.002, 0.0)
	await _feed_live(mic, 1.5, 0.2, 220.0)
	var paused_at := Time.get_ticks_msec()
	while panel._input.text != "About the fleet, Hold the northern line" and Time.get_ticks_msec() - paused_at < 2000:
		mic.feed(_tone(0.1, 0.002, 0.0))
		await _wait(0.1)
	_check("what is heard is added after what was typed", panel._input.text == "About the fleet, Hold the northern line", panel._input.text)
	var before := panel.messages.size()
	mic.press()
	await _until(func() -> bool: return mic.phase == "idle", 10.0)
	await _wait(0.6)
	_check("pressing again stops without sending and keeps what was heard after what was typed", panel.messages.size() == before and panel._input.text == "About the fleet, Hold the northern line", panel._input.text)
	panel._input.text = ""
	panel._update_send()
	panel._on_clear_pressed()
	await _wait(1.0)


func _trigger(name: String, chevron: String, retired := false) -> Button:
	var toggle: Button = panel._recipient_trigger
	if toggle == null or not is_instance_valid(toggle) or not toggle.is_visible_in_tree():
		return null
	if _find_text(toggle, name) and _find_text(toggle, chevron) and _find_text(toggle, "(retired)") == retired:
		return toggle
	return null


func _bubbles(role: String) -> Array:
	var found: Array = []
	var queue: Array = [panel.body]
	while not queue.is_empty():
		var node: Node = queue.pop_front()
		if node is PanelContainer and str(node.get_meta("role", "")) == role and (node as Control).is_visible_in_tree():
			found.append(node)
		queue.append_array(node.get_children())
	return found


func _conversation_look() -> void:
	_check("the drawer is a dark navy conversation surface", panel.tint == Color("#111d2a"))
	_check("the header reads ADVISOR beside a ◇", panel.header_title.uppercase and panel.header_title.get_parent().get_parent().get_child(0) is Label and (panel.header_title.get_parent().get_parent().get_child(0) as Label).text == "◇")
	_check("the send button is a conventional arrow, not a rocket", panel._send_button.text.is_empty() and panel._send_button.icon != null and panel._send_button.tooltip_text == "Send message" and panel._send_button.custom_minimum_size == Vector2(42, 42) and _find_button(panel, "🚀") == null)
	panel._input.release_focus()
	panel._style_field()
	var normal := panel._field.get_theme_stylebox("panel") as StyleBoxFlat
	_check("the composer is a rectangular navy field holding the box and the microphone", normal != null and normal.bg_color == Color("#192b3b") and normal.corner_radius_top_left == 6 and panel._input.custom_minimum_size.y >= 42.0 and panel._mic.get_parent().get_parent() == panel._field)
	var users := _bubbles("user")
	var replies := _bubbles("advisor")
	var user_style: StyleBoxFlat = (users[0] as PanelContainer).get_theme_stylebox("panel") as StyleBoxFlat if not users.is_empty() else null
	var reply_style: StyleBoxFlat = (replies[0] as PanelContainer).get_theme_stylebox("panel") as StyleBoxFlat if not replies.is_empty() else null
	_check("the player's message stays a compact blue-toned box on the right", user_style != null and user_style.bg_color == Color("#27475e") and (users[0] as Control).size_flags_horizontal == Control.SIZE_SHRINK_END and (users[0] as Control).size.x <= panel._list_width() * 0.89 + 1.0)
	_check("a reply is open text on a narrow left rail, the full width", reply_style != null and reply_style.bg_color.a == 0.0 and reply_style.border_width_left == 2 and reply_style.border_color == Color("#3b6681") and absf((replies[0] as Control).size.x - panel._list_width()) < 2.0)
	var speaker := _speaker_label()
	_check("the speaker is named in the accent", speaker != null and speaker.get_theme_color("font_color") == Color("#85cbe6"))


func _speaker_label() -> Label:
	var queue: Array = [panel.body]
	while not queue.is_empty():
		var node: Node = queue.pop_front()
		if node is Label and (node as Label).text.begins_with(" ") and (node as Label).get_parent() is HBoxContainer and (node as Label).get_parent().get_child(0) is Label and ((node as Label).get_parent().get_child(0) as Label).text == "🧭" and (node as Label).is_visible_in_tree():
			return node
		queue.append_array(node.get_children())
	return null


func _picker_look() -> void:
	var selects: Array = []
	var queue: Array = [panel]
	while not queue.is_empty():
		var node: Node = queue.pop_front()
		if node is AdvisorPanel.RecipientRow and (node as Control).is_visible_in_tree():
			selects.append(node)
		queue.append_array(node.get_children())
	var current: Variant = selects.filter(func(node: Node) -> bool: return bool(node.get_meta("current", false)))
	var current_style: StyleBoxFlat = (current[0] as PanelContainer).get_theme_stylebox("panel") as StyleBoxFlat if (current as Array).size() == 1 else null
	_check("the contact list is a ledger with the open conversation marked by an accent rail", current_style != null and current_style.border_width_left == 2 and current_style.border_color == Color("#85cbe6") and current_style.corner_radius_top_left == 0)
	var edit := _find_tipped(panel, "Edit", "Edit chief advisor")
	var edit_style: StyleBoxFlat = edit.get_theme_stylebox("normal") as StyleBoxFlat if edit else null
	_check("Edit is a quiet outlined action", edit_style != null and edit_style.bg_color.a == 0.0 and edit_style.corner_radius_top_left == 5)
	await _shoot("advisor-19b-contact-ledger")
	if (current as Array).size() == 1:
		(current[0] as AdvisorPanel.RecipientRow).pressed.emit()
		await _frames(3)
	_check("choosing a conversation folds the list away", not panel._recipients_open and _trigger("Chief advisor", "▾") != null)
	_trigger("Chief advisor", "▾").pressed.emit()
	await _frames(3)


func _contact_named(name: String) -> Dictionary:
	for item in panel.contacts:
		if str((item as Dictionary).get("name", "")) == name:
			return item
	return {}


func _labels_with(node: Node, text: String) -> bool:
	if node is Label and (node as Label).text.contains(text) and (node as Label).is_visible_in_tree():
		return true
	if node is Button and (node as Button).text.contains(text) and (node as Button).is_visible_in_tree():
		return true
	if node is RichTextLabel and (node as RichTextLabel).get_parsed_text().contains(text) and (node as RichTextLabel).is_visible_in_tree():
		return true
	for child in node.get_children():
		if _labels_with(child, text):
			return true
	return false


func _find_option_with(node: Node, item: String) -> OptionButton:
	if node is OptionButton and (node as OptionButton).is_visible_in_tree() and _option_index(node as OptionButton, item) >= 0:
		return node as OptionButton
	for child in node.get_children():
		var found := _find_option_with(child, item)
		if found:
			return found
	return null


func _option_index(choose: OptionButton, item: String) -> int:
	if choose == null:
		return -1
	for index in range(choose.item_count):
		if choose.get_item_text(index) == item:
			return index
	return -1


func _pick(choose: OptionButton, item: String) -> void:
	var at := _option_index(choose, item)
	if at >= 0:
		choose.select(at)
		choose.item_selected.emit(at)
	await _frames(3)


func _find_tipped(node: Node, text: String, tip: String) -> Button:
	if node is Button and (node as Button).text == text and (node as Button).tooltip_text == tip and (node as Button).is_visible_in_tree():
		return node as Button
	for child in node.get_children():
		var found := _find_tipped(child, text, tip)
		if found:
			return found
	return null


func _row_button(node: Node, name: String, text: String) -> Button:
	if node is HBoxContainer and _find_text(node, name):
		var found := _find_button(node, text)
		if found:
			return found
	for child in node.get_children():
		var found := _row_button(child, name, text)
		if found:
			return found
	return null


func _ask_panel(text: String, count: int) -> bool:
	panel._input.text = text
	panel._update_send()
	panel._send_from_composer()
	return await _until(func() -> bool: return not panel._loading and panel.messages.size() == count, 90.0)


func _contacts() -> void:
	var seeded: Dictionary = await main.engine.request("country.standin_seed")
	_check("the player's government is in the Political World", seeded.get("ok", false))
	_check("the two offices of the player's government are offered", await _until(func() -> bool: return panel.offices.size() == 2, 15.0), str(panel.offices))
	_check("the recipients bar reads Chief advisor with + Contact", _trigger("Chief advisor", "▾") != null and _find_button(panel, "+ Contact") != null and _find_button(panel, "+ Contact").tooltip_text == "Add an official or advisor")
	_trigger("Chief advisor", "▾").pressed.emit()
	await _frames(3)
	_check("the list opens with the original conversation and its Edit", _trigger("Chief advisor", "▴") != null and _labels_with(panel, "Chief advisor · Original conversation") and _find_tipped(panel, "Edit", "Edit chief advisor") != null)
	await _picker_look()
	_find_button(panel, "+ Contact").pressed.emit()
	await _frames(3)
	var kinds := _find_option_with(panel, "Advisor / Minister")
	_check("a new recipient is an Advisor / Minister, one of four types", kinds != null and kinds.get_item_text(kinds.selected) == "Advisor / Minister" and kinds.item_count == 4 and _option_index(kinds, "Citizen / Civilian") >= 0 and _option_index(kinds, "Foreign Official") >= 0 and _option_index(kinds, "Other Character") >= 0)
	_check("the editor offers a link to the Political World", _find_text(panel, "Add recipient") and _find_text(panel, "Recipient type") and _find_text(panel, "Link to Political World (optional)") and _find_text(panel, "Name") and _find_text(panel, "Government position") and _find_text(panel, "Personality and principles") and _find_text(panel, "0/1200"))
	var save_button := _find_button(panel, "Save recipient")
	_check("Save recipient waits for a name and a position", save_button != null and save_button.disabled)
	var choose := _find_option_with(panel, "Head of government: Manuel Valls")
	_check("the head of government is offered by name", choose != null and choose.get_item_text(0) == "Independent / custom official")
	if choose:
		await _pick(choose, "Head of government: Manuel Valls")
	_check("a linked contact takes the officeholder's name and says so", str(panel._recipient_draft.get("name", "")) == "Manuel Valls" and _find_text(panel, "Linked to head of government: Manuel Valls. A replacement will not inherit this conversation."))
	var fixed := _find_option_with(panel, "Advisor / Minister")
	_check("a linked contact's type is fixed", fixed != null and fixed.disabled)
	panel._recipient_draft["personality"] = "Blunt about the deficit.\nLoyal to the President."
	await _shoot("advisor-20-contact-editor")
	panel._submit_recipient()
	_check("saving the contact opens its conversation", await _until(func() -> bool: return panel.active_thread != "chief" and not panel._thread_switching, 15.0), panel.active_thread)
	await _frames(3)
	var valls := _contact_named("Manuel Valls")
	_check("the contact is kept with its link, type and personality", not valls.is_empty() and str(valls.get("title", "")) == "Head of government" and typeof(valls.get("binding")) == TYPE_DICTIONARY and str(valls.get("recipientType", "")) == "advisor-minister" and str(valls.get("personality", "")) == "Blunt about the deficit.\nLoyal to the President." and str(valls.get("status", "")) == "current", JSON.stringify(valls))
	_check("the bar names the contact and its office", _trigger("Manuel Valls", "▴") != null and _find_text(panel, "Head of government · Political World"))
	_check("the list gives the contact's type", _labels_with(panel, "Head of government · Advisor / Minister"))
	_check("the composer has no placeholder for a contact", panel._input.placeholder_text.is_empty() and panel.messages.is_empty(), panel._input.placeholder_text)
	var actions_before := JSON.stringify(await _doc("actions")).count("Convene the budget cabinet")
	_check("the contact answers", await _ask_panel("What do you make of the budget?", 2), str(panel.messages.size()))
	await _wait(0.8)
	var answer: Dictionary = panel.messages[1] if panel.messages.size() > 1 else {}
	_check("the contact speaks under its own name", _labels_with(panel, " Manuel Valls") and not _find_text(panel, " Advisor"))
	var minister_proposals: Array = answer.get("actionProposals", []) if typeof(answer.get("actionProposals")) == TYPE_ARRAY else []
	_check("a minister's Action waits for the player's review", str(answer.get("role", "")) == "advisor" and minister_proposals.size() == 1 and not bool(answer.get("suggestionsNotApplied", false)) and not answer.has("actionsSummary") and JSON.stringify(await _doc("actions")).count("Convene the budget cabinet") == actions_before)
	_check("a minister's Projects go on the board", typeof(answer.get("projectsSummary")) == TYPE_ARRAY, JSON.stringify(answer.get("projectsSummary")))
	_check("a minister drafts letters but places no troops", _find_button(panel, "✉️ Draft to Germany") != null and _find_button(panel, "📍 Place Brigade de Lorraine here") == null)
	var minister_proceed := _find_button(panel, "Proceed / Queue")
	_check("a minister's proposal has its Proceed", minister_proceed != null)
	if minister_proceed:
		await _scroll_to(minister_proceed)
		minister_proceed.pressed.emit()
		_check("Proceed answers", await _until(func() -> bool: return _find_button(panel, "Queueing…") == null and not panel._loading and panel._side_effects == 0, 20.0))
		await _frames(3)
		_check("an order already given is refused on the card, not queued twice", _labels_with(panel, "so it was not queued again") and JSON.stringify(await _doc("actions")).count("Convene the budget cabinet") == actions_before)
		await _shoot("advisor-21b-minister-proposal-refused")
	var stored: Variant = await _doc("advisor")
	var stored_text := JSON.stringify(stored)
	_check("the contact and its conversation share the advisor file", typeof(stored) == TYPE_ARRAY and stored_text.contains("advisor-contact") and stored_text.count("\"threadId\":\"%s\"" % panel.active_thread) == 2, stored_text.left(300))
	panel.scroll.scroll_vertical = 0
	await _frames(3)
	await _shoot("advisor-21-contact-reply")
	var contact_thread: String = panel.active_thread
	await panel._select_recipient("chief")
	_check("the chief advisor's conversation is its own", panel.active_thread == "chief" and panel.messages.is_empty() and panel._input.placeholder_text.is_empty())
	await panel._select_recipient(contact_thread)
	_check("and the contact's comes back with it", panel.active_thread == contact_thread and panel.messages.size() == 2)
	await _frames(3)
	var retire := _row_button(panel, "Manuel Valls", "Retire")
	_check("each contact offers Retire", retire != null and retire.tooltip_text == "Retire contact")
	if retire:
		retire.pressed.emit()
		await _frames(3)
	_check("Retire asks Cancel or Retire contact", _find_text(panel, "Retire Manuel Valls?") and _find_text(panel, "The conversation and personality will be preserved. You can restore this contact later.") and _find_button(panel, "Cancel") != null and _find_button(panel, "Retire contact") != null and not bool(_contact_named("Manuel Valls").get("archived", false)))
	await _shoot("advisor-22a-retire-confirm")
	if _find_button(panel, "Cancel"):
		_find_button(panel, "Cancel").pressed.emit()
		await _frames(3)
	_check("Cancel keeps the contact", not _find_text(panel, "Retire Manuel Valls?") and not bool(_contact_named("Manuel Valls").get("archived", false)))
	await panel._retire_recipient(_contact_named("Manuel Valls"), true)
	_check("nothing is retired without the explicit choice", not bool(_contact_named("Manuel Valls").get("archived", false)))
	retire = _row_button(panel, "Manuel Valls", "Retire")
	if retire:
		retire.pressed.emit()
		await _frames(3)
	if _find_button(panel, "Retire contact"):
		_find_button(panel, "Retire contact").pressed.emit()
	await _until(func() -> bool: return panel.active_thread == "chief" and not panel._thread_switching and bool(_contact_named("Manuel Valls").get("archived", false)), 10.0)
	await _frames(3)
	_check("a retired contact leaves for the chief advisor", bool(_contact_named("Manuel Valls").get("archived", false)) and panel.active_thread == "chief" and _find_button(panel, "Show retired contacts and groups") != null)
	_find_button(panel, "Show retired contacts and groups").pressed.emit()
	await _frames(3)
	_check("retired contacts can be shown", _find_text(panel, "Manuel Valls · Retired") and _find_button(panel, "Restore") != null)
	await panel._select_recipient(contact_thread)
	await _frames(3)
	panel._input.text = "One more thing."
	panel._update_send()
	_check("a retired contact cannot be written to", panel._input.placeholder_text == "This contact is retired — restore to reply" and not panel._input.editable and panel._send_button.disabled and _trigger("Manuel Valls", "▴", true) != null)
	_check("a retired contact's proposals cannot be approved", _find_button(panel, "Proceed / Queue") == null and _find_button(panel, "Discuss") == null)
	await _shoot("advisor-22-contact-retired")
	await panel._retire_recipient(_contact_named("Manuel Valls"), false)
	await _frames(3)
	panel._update_send()
	_check("Restore lets it be written to again", not bool(_contact_named("Manuel Valls").get("archived", true)) and panel._input.editable and not panel._send_button.disabled)
	panel._input.text = ""
	panel._open_recipient_editor(_contact_named("Manuel Valls"))
	await _frames(3)
	var linked_type := _find_option_with(panel, "Advisor / Minister")
	_check("Edit keeps a linked name and type fixed", _find_text(panel, "Edit recipient") and _find_option_with(panel, "Independent / custom official") == null and linked_type != null and linked_type.disabled and _find_text(panel, "Recipient type can only change before conversation history exists."))
	panel._recipient_draft["title"] = "Prime Minister"
	await panel._submit_recipient()
	_check("an edit is saved", str(_contact_named("Manuel Valls").get("title", "")) == "Prime Minister" and panel._recipient_editor.is_empty())
	await _shoot("advisor-23-contact-edited")
	await _character()
	await _chief_identity()
	await _unsupported_type()
	await _several_action_fences()
	await _promised_action_recovered()
	await _groups()


func _character() -> void:
	var before_thread: String = panel.active_thread
	_find_button(panel, "+ Contact").pressed.emit()
	await _frames(3)
	var kinds := _find_option_with(panel, "Citizen / Civilian")
	_check("the type list is offered for a new contact", kinds != null)
	if kinds:
		await _pick(kinds, "Citizen / Civilian")
	_check("a character needs no Political World office", str(panel._recipient_draft.get("recipientType", "")) == "citizen-civilian" and not _find_text(panel, "Link to Political World (optional)") and _find_text(panel, "Position / role") and _find_text(panel, "You can speak with this character without a Political World office. Only public scenario information is available to them."))
	panel._recipient_draft["name"] = "Jeanne Martin"
	panel._recipient_draft["title"] = "Baker in Lyon"
	panel._recipient_draft["personality"] = "Plain-spoken; worried about the price of bread."
	panel._render_recipients()
	await _frames(2)
	await _shoot("advisor-24-character-editor")
	panel._submit_recipient()
	_check("saving the character opens its conversation", await _until(func() -> bool: return panel.active_thread != before_thread and panel.active_thread != "chief" and not panel._thread_switching, 15.0), panel.active_thread)
	await _frames(3)
	var jeanne := _contact_named("Jeanne Martin")
	_check("the character is kept as a Citizen / Civilian with no office", str(jeanne.get("recipientType", "")) == "citizen-civilian" and typeof(jeanne.get("binding")) != TYPE_DICTIONARY, JSON.stringify(jeanne))
	_check("a character's conversation says what it can see", _find_text(panel, "This character uses only the public scenario timeline and their own conversation history. Private government records and diplomacy are not shared.") and _find_text(panel, "No messages yet. Start your conversation.") and panel._input.placeholder_text.is_empty(), panel._input.placeholder_text)
	_check("the list gives the character's type", _labels_with(panel, "Baker in Lyon · Citizen / Civilian"))
	var actions_before := JSON.stringify(await _doc("actions")).count("Hold a rally for the budget")
	_check("the character answers", await _ask_panel("What are people saying about the budget?", 2), str(panel.messages.size()))
	await _wait(0.6)
	var said: Dictionary = panel.messages[1] if panel.messages.size() > 1 else {}
	_check("the character speaks from public context only", str(said.get("role", "")) == "advisor" and str(said.get("text", "")).begins_with("I only know what the papers print") and not str(said.get("text", "")).contains("LEAKED"), str(said.get("text", "")).left(160))
	var world_text := JSON.stringify(await _doc("world"))
	_check("a character's Actions and Projects are not applied", bool(said.get("suggestionsNotApplied", false)) and not said.has("actionProposals") and not said.has("projectsSummary") and not world_text.contains("Neighbourhood Budget Committee") and JSON.stringify(await _doc("actions")).count("Hold a rally for the budget") == actions_before)
	_check("and the reply says so, with nothing to approve", _find_text(panel, "This official's suggested Actions or Projects were not applied. Authorize them through your chief advisor or the relevant panel.") and _find_button(panel, "Proceed / Queue") == null)
	_check("a character speaks under its own name", _labels_with(panel, " Jeanne Martin"))
	var forged: Dictionary = await main.engine.request("advisor.proceed", {"threadId": panel.active_thread, "messageId": str(said.get("id", "")), "proposalId": "proposal-0"})
	var forged_result: Dictionary = forged.get("result", {}) if forged.get("ok", false) else {}
	_check("a character cannot submit an Action even when asked directly", not bool(forged_result.get("ok", true)) and str(forged_result.get("error", "")).contains("Only an active domestic Advisor / Minister conversation"), JSON.stringify(forged_result))
	await _shoot("advisor-25-character-reply")
	panel._open_recipient_editor(_contact_named("Jeanne Martin"))
	await _frames(3)
	var retype := _find_option_with(panel, "Advisor / Minister")
	if retype:
		await _pick(retype, "Advisor / Minister")
	await panel._submit_recipient()
	await _frames(3)
	_check("a character with history cannot become a minister", str(_contact_named("Jeanne Martin").get("recipientType", "")) == "citizen-civilian" and panel._recipient_error.contains("Cannot change a recipient type with existing conversation history"), panel._recipient_error)
	panel._recipient_editor = ""
	panel._recipient_error = ""
	panel._render_recipients()


func _chief_identity() -> void:
	await panel._select_recipient("chief")
	await _frames(3)
	panel._recipients_open = true
	panel._render_recipients()
	await _frames(2)
	var edit := _find_tipped(panel, "Edit", "Edit chief advisor")
	_check("the chief advisor has Edit and no Retire", edit != null and edit.get_parent().get_child_count() == 2)
	if edit:
		edit.pressed.emit()
		await _frames(3)
	_check("the chief advisor opens in its own editor", _find_text(panel, "Edit chief advisor") and _find_text(panel, "Position / title") and not _find_text(panel, "Recipient type") and _find_button(panel, "Save chief advisor") != null and _find_button(panel, "Restore scenario defaults") == null and str(panel._recipient_draft.get("name", "")) == "Chief advisor" and str(panel._recipient_draft.get("title", "")) == "Chief advisor")
	panel._recipient_draft["name"] = "Dmitri Orlov"
	panel._recipient_draft["title"] = "Chief of Staff"
	panel._recipient_draft["personality"] = "Candid and pragmatic; challenges weak arguments."
	await panel._submit_recipient()
	await _frames(3)
	_check("the chief advisor takes its new name and title", str(panel.chief_profile.get("name", "")) == "Dmitri Orlov" and _trigger("Dmitri Orlov", "▴") != null and _find_text(panel, "Chief of Staff") and _labels_with(panel, "Dmitri Orlov · Original conversation") and panel._input.placeholder_text.is_empty(), panel._input.placeholder_text)
	var stored := JSON.stringify(await _doc("advisor"))
	_check("the identity is kept as its own record", stored.contains("advisor-chief-profile") and stored.contains("Candid and pragmatic"))
	await _shoot("advisor-26-chief-customised")
	var before := panel.messages.size()
	_check("the chief advisor answers", await _ask_panel("Who am I speaking with?", before + 2), str(panel.messages.size()))
	await _wait(0.6)
	var reply: Dictionary = panel.messages[panel.messages.size() - 1]
	_check("the chief advisor answers as its new self", str(reply.get("text", "")).begins_with("I am Dmitri Orlov.") and _labels_with(panel, " Dmitri Orlov"), str(reply.get("text", "")).left(80))
	_check("the chief's Action still waits for review", typeof(reply.get("actionProposals")) == TYPE_ARRAY and not reply.has("actionsSummary"))
	await _shoot("advisor-27-chief-reply")
	edit = _find_tipped(panel, "Edit", "Edit chief advisor")
	if edit:
		edit.pressed.emit()
		await _frames(3)
	var defaults := _find_button(panel, "Restore scenario defaults")
	_check("Restore scenario defaults is offered once customised", defaults != null and str(panel._recipient_draft.get("name", "")) == "Dmitri Orlov")
	if defaults:
		defaults.pressed.emit()
		await _until(func() -> bool: return panel.chief_profile.is_empty() and not panel._recipient_saving, 10.0)
		await _frames(3)
	stored = JSON.stringify(await _doc("advisor"))
	_check("Restore scenario defaults brings back the scenario's advisor and keeps the conversation", panel.chief_profile.is_empty() and _trigger("Chief advisor", "▴") != null and not stored.contains("advisor-chief-profile") and stored.contains("Who am I speaking with?") and panel.messages.size() == before + 2 and panel._recipient_editor.is_empty())


func _count_buttons(node: Node, text: String) -> int:
	var count := 1 if node is Button and (node as Button).text == text and (node as Button).is_visible_in_tree() else 0
	for child in node.get_children():
		count += _count_buttons(child, text)
	return count


func _several_action_fences() -> void:
	await panel._select_recipient("chief")
	await _frames(3)
	var before := panel.messages.size()
	_check("the chief advisor answers with three Action blocks", await _ask_panel("Give me each order separately.", before + 2), str(panel.messages.size()))
	await _wait(0.6)
	var reply: Dictionary = panel.messages[panel.messages.size() - 1]
	var proposals: Array = reply.get("actionProposals", []) if typeof(reply.get("actionProposals")) == TYPE_ARRAY else []
	var titles := JSON.stringify(proposals)
	_check("every fenced Action block is offered for review, in order", proposals.size() == 2 and titles.find("Recall the ambassador from Tripoli") >= 0 and titles.find("Open talks with Berlin on the fiscal rules") > titles.find("Recall the ambassador from Tripoli") and not reply.has("actionsSummary"), titles.left(300))
	var problems: Array = reply.get("actionsProblems", []) if typeof(reply.get("actionsProblems")) == TYPE_ARRAY else []
	_check("the block that is not a list is reported and offers nothing", problems.has("Action block 2 was not a list; no proposals were offered from it.") and not titles.contains("Not a list of orders"), JSON.stringify(problems))
	_check("both proposals have their card and no fence is left as raw code", _count_buttons(panel, "Proceed / Queue") >= 2 and _labels_with(panel, "Recall the ambassador from Tripoli") and _labels_with(panel, "Open talks with Berlin on the fiscal rules") and not _labels_with(panel, "Not a list of orders") and not _labels_with(panel, "```"))
	_check("nothing from the reply is queued before Proceed", not JSON.stringify(await _doc("actions")).contains("Recall the ambassador from Tripoli"))
	var card := _find_button(panel, "Proceed / Queue")
	if card:
		await _scroll_to(card)
	await _shoot("advisor-28-several-action-fences")


func _promised_action_recovered() -> void:
	await panel._select_recipient("chief")
	await _frames(3)
	var before := panel.messages.size()
	_check("the chief advisor promises an order without its block", await _ask_panel("Draft the promised order to recall our ambassador.", before + 2), str(panel.messages.size()))
	await _wait(0.6)
	var reply: Dictionary = panel.messages[panel.messages.size() - 1]
	var proposals: Array = reply.get("actionProposals", []) if typeof(reply.get("actionProposals")) == TYPE_ARRAY else []
	_check("the completeness check restores the missing review card", proposals.size() == 1 and JSON.stringify(proposals).contains("Recall the ambassador from Tripoli") and _count_buttons(panel, "Proceed / Queue") >= 1, JSON.stringify(proposals).left(200))
	_check("the restored order still waits for Proceed", not JSON.stringify(await _doc("actions")).contains("Recall our ambassador from Tripoli for consultations."))
	var card := _find_button(panel, "Proceed / Queue")
	if card:
		await _scroll_to(card)
	await _shoot("advisor-29-promised-action-recovered")


func _group_named(name: String) -> Dictionary:
	for item in panel.groups:
		if str((item as Dictionary).get("name", "")) == name:
			return item
	return {}


func _checkbox(node: Node, text: String) -> CheckBox:
	if node is CheckBox and (node as CheckBox).text == text and (node as CheckBox).is_visible_in_tree():
		return node as CheckBox
	for child in node.get_children():
		var found := _checkbox(child, text)
		if found:
			return found
	return null


func _groups() -> void:
	await panel._select_recipient("chief")
	await _frames(3)
	var add_group := _find_button(panel, "+ Group")
	_check("the recipients bar offers + Group before + Contact", add_group != null and add_group.tooltip_text == "Convene multiple advisors with independent voices" and add_group.get_index() < _find_button(panel, "+ Contact").get_index())
	if add_group:
		add_group.pressed.emit()
		await _frames(3)
	_check("+ Group opens the group editor with the chief advisor already in", _find_text(panel, "Create group chat") and _find_text(panel, "Group name") and panel._group_draft.get("memberIds", []) == ["chief"] and _checkbox(panel, "Chief advisor · Chief advisor") != null and _checkbox(panel, "Chief advisor · Chief advisor").button_pressed)
	_check("only government advisors can be invited", _checkbox(panel, "Manuel Valls · Prime Minister") != null and _checkbox(panel, "Jeanne Martin · Baker in Lyon") == null)
	var save_group := _find_button(panel, "Save group")
	_check("Save group waits for a name and a second member", save_group != null and save_group.disabled)
	var valls_box := _checkbox(panel, "Manuel Valls · Prime Minister")
	if valls_box:
		valls_box.button_pressed = true
		await _frames(3)
	panel._group_draft["name"] = "Budget Group"
	panel._render_recipients()
	await _frames(3)
	await _shoot("advisor-29-group-editor")
	_check("with a name and two members the group can be saved", _find_button(panel, "Save group") != null and not _find_button(panel, "Save group").disabled)
	await panel._submit_group()
	_check("saving the group opens its conversation", await _until(func() -> bool: return panel.active_thread.begins_with("advisor-group-") and not panel._thread_switching, 15.0), panel.active_thread)
	await _frames(3)
	var group := _group_named("Budget Group")
	_check("the group keeps its two members", (group.get("memberIds", []) as Array).size() == 2 and (group.get("memberIds", []) as Array).has("chief"), JSON.stringify(group))
	_check("the bar names the group and its members", _trigger("Budget Group", "▴") != null and _find_text(panel, "2 group members · individual personalities") and _find_text(panel, "No group conversation yet. Ask the participants a question to start."))
	await _shoot("advisor-30-group-empty")
	_check("the group answers, each member under their own name", await _ask_panel("How do we fix the budget?", 3), str(panel.messages.size()))
	await _wait(0.8)
	var speakers := {}
	for message in panel.messages:
		var entry: Dictionary = message
		if str(entry.get("role", "")) == "advisor":
			speakers[str(entry.get("speakerId", ""))] = entry
	_check("both members spoke, each reply carrying its speaker", speakers.size() == 2 and speakers.has("chief"), JSON.stringify(speakers.keys()))
	_check("each speaker is labelled by name", _labels_with(panel, " Chief advisor") and _labels_with(panel, " Manuel Valls") and _labels_with(panel, "I am Manuel Valls."))
	var group_proposals := 0
	for key in speakers.keys():
		group_proposals += ((speakers[key] as Dictionary).get("actionProposals", []) as Array).size()
	_check("a group member's Action waits for review on their own reply", group_proposals == 2 and _count_buttons(panel, "Proceed / Queue") >= 2 and not JSON.stringify(await _doc("actions")).contains("Publish the spending review"))
	var stored_group := JSON.stringify(await _doc("advisor"))
	_check("the group, its question and both replies are saved", stored_group.contains("advisor-group") and stored_group.count("\"threadId\":\"%s\"" % panel.active_thread) == 3, stored_group.left(200))
	panel.scroll.scroll_vertical = 0
	await _frames(3)
	await _shoot("advisor-31-group-reply")
	_check("everyone may pass", await _ask_panel("If you agree, say nothing at all.", 6), str(panel.messages.size()))
	await _wait(0.6)
	var silent := 0
	for message in panel.messages:
		if bool((message as Dictionary).get("silent", false)):
			silent += 1
	_check("both passes are kept as silent replies with no bubble", silent == 2 and _bubbles("advisor").size() == 2, "%d silent, %d bubbles" % [silent, _bubbles("advisor").size()])
	_check("a turn everyone passed on says so", _find_text(panel, "All group members passed on this turn. No answer or execution was recorded."))
	await _shoot("advisor-32-group-all-passed")
	var group_id: String = panel.active_thread
	var console: Control = (load("res://scripts/ui/debug_console.gd") as GDScript).new()
	var layer := CanvasLayer.new()
	layer.layer = 120
	root.add_child(layer)
	layer.add_child(console)
	console.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	console.setup(main.engine, {"export_dir": OS.get_environment("OH_NATIVE_DOWNLOADS"), "reveal_saved_files": false})
	await console.open()
	await _wait(0.6)
	var grouped: Array = (console._data.get("rows", []) as Array).filter(func(row: Variant) -> bool: return str((row as Dictionary).get("kind", "")) == "group" and str((row as Dictionary).get("name", "")) == "Budget Group")
	_check("the AI console folds a group turn into one row", grouped.size() == 2 and _labels_with(console, "Group Chat: Budget Group") and _labels_with(console, "speakers completed") and _labels_with(console, "INTERACTIONS"), "%d group rows" % grouped.size())
	if not grouped.is_empty():
		console._toggle_group(str((grouped[0] as Dictionary).get("key", "")))
		await _wait(0.3)
	await _shoot("advisor-33-console-group-turn")
	console.close()
	layer.queue_free()
	await _frames(2)
	await _edit_proposal_note()
	var retire_group := _row_button(panel, "◈ Budget Group", "Retire")
	if retire_group == null:
		panel._recipients_open = true
		panel._render_recipients()
		await _frames(3)
		retire_group = _row_button(panel, "◈ Budget Group", "Retire")
	_check("a group offers Retire", retire_group != null)
	if retire_group:
		retire_group.pressed.emit()
		await _frames(3)
	_check("Retire asks before retiring a group", _find_text(panel, "Retire this group chat?") and _find_text(panel, "Its transcript and each participant's existing conversation are preserved.") and _find_button(panel, "Retire group") != null)
	await _shoot("advisor-34-group-retire-confirm")
	if _find_button(panel, "Retire group"):
		_find_button(panel, "Retire group").pressed.emit()
	await _until(func() -> bool: return panel.active_thread == "chief" and not panel._thread_switching and bool(_group_named("Budget Group").get("archived", false)), 10.0)
	await _frames(3)
	_check("a retired group returns to the chief advisor", panel.active_thread == "chief" and bool(_group_named("Budget Group").get("archived", false)))
	panel._recipients_open = true
	panel._recipient_show_archived = false
	panel._render_recipients()
	await _frames(3)
	_check("retired contacts and groups are shown together", _find_button(panel, "Show retired contacts and groups") != null and not _labels_with(panel, "◈ Budget Group"))
	await panel._select_recipient(group_id)
	await _frames(3)
	_check("a retired group cannot be written to", panel._input.placeholder_text == "This group chat is retired — restore to reply" and not panel._input.editable)
	await panel._retire_group(_group_named("Budget Group"), false)
	await _frames(3)
	_check("Restore brings the group back", not bool(_group_named("Budget Group").get("archived", true)) and panel._input.editable)
	await panel._select_recipient("chief")
	await _frames(3)
	await _reorder()


func _edit_proposal_note() -> void:
	var actions: Variant = await _doc("actions")
	var planned := {}
	for item in (actions as Array) if typeof(actions) == TYPE_ARRAY else []:
		if str((item as Dictionary).get("status", "")) == "planned":
			planned = item
			break
	_check("a queued Action exists to edit", not planned.is_empty())
	if planned.is_empty():
		return
	var kept: Array = panel.messages.duplicate()
	var kept_views: Array = panel.views.duplicate()
	panel.messages.append({"id": "advisor-reply-forged-edit", "role": "advisor", "speakerId": "chief", "text": "Rename it.", "time": "", "actionProposals": [{"id": "proposal-0", "operation": "edit", "targetId": str(planned.get("id", "")), "title": "Renamed order"}], "actionReceipts": {"proposal-0": {"status": "updated"}}})
	panel.views.append({})
	await panel._sync_receipts()
	await _frames(2)
	var forged: Dictionary = panel.messages[panel.messages.size() - 1]
	_check("a receipt the saved conversation lacks is dropped from the panel", not forged.has("actionReceipts"), JSON.stringify(forged.get("actionReceipts", null)))
	await panel._refresh_views()
	await _frames(3)
	_check("an edit of a queued Action says it updates that Action", _labels_with(panel, "This updates the existing queued Action %s. It will not create a separate Action." % str(planned.get("title", ""))) and _find_button(panel, "Proceed / Update") != null)
	var update := _find_button(panel, "Proceed / Update")
	if update:
		await _scroll_to(update)
	await _shoot("advisor-35-edit-updates-queued")
	panel.messages = kept
	panel.views = kept_views
	panel._render(false)


func _reorder() -> void:
	panel._recipients_open = true
	panel._render_recipients()
	await _frames(3)
	var first := str((panel.contacts[0] as Dictionary).get("name", "")) if not panel.contacts.is_empty() else ""
	_check("each contact has a drag handle", _find_button(panel, "⠿") != null and _find_button(panel, "⠿").tooltip_text == "Drag the row to reorder; Arrow Up or Down moves this contact")
	var valls := str(_contact_named("Manuel Valls").get("id", ""))
	var jeanne := str(_contact_named("Jeanne Martin").get("id", ""))
	panel._drag_id = valls
	panel._drag_hover = jeanne
	panel._render_recipients()
	await _frames(3)
	await _shoot("advisor-36-contact-drag")
	panel._drag_id = ""
	panel._drag_hover = ""
	await panel._reorder_recipients(valls, jeanne)
	await _frames(3)
	var names: Array = panel.contacts.map(func(item: Variant) -> String: return str((item as Dictionary).get("name", "")))
	_check("dropping a contact on another moves it there", first == "Manuel Valls" and names.find("Jeanne Martin") < names.find("Manuel Valls"), JSON.stringify(names))
	var stored := JSON.stringify(await _doc("advisor"))
	_check("the new order is saved", stored.find("Jeanne Martin") < stored.find("Manuel Valls"))
	panel._recipients_open = false
	panel._render_recipients()


func _unsupported_type() -> void:
	var kept_contacts: Array = panel.contacts.duplicate(true)
	var kept_thread: String = panel.active_thread
	panel.contacts.append({"id": "advisor-unknownkind01", "name": "Odd Visitor", "title": "Unknown", "personality": "", "recipientType": "", "typeLabel": "", "archived": false, "binding": null, "status": "unbound"})
	panel.active_thread = "advisor-unknownkind01"
	panel._apply_composer()
	panel._render_recipients()
	await _frames(2)
	_check("an unsupported recipient type cannot be written to", panel._input.placeholder_text == "Unsupported recipient type — cannot open conversation" and not panel._input.editable and _labels_with(panel, "Unknown · Unsupported recipient type"))
	panel.contacts = kept_contacts
	panel.active_thread = kept_thread
	panel._apply_composer()
	panel._render_recipients()


func _finish(code: int) -> void:
	main.engine.stop()
	await _frames(2)
	quit(code)
