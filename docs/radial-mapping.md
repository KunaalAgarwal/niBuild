# Radial edge mapping

Draft interaction spec for the niBuild workflow canvas. Borrow Rabix Composer’s circular port layout. Keep the established node color families and leave menu-to-canvas dragging as a separate change.

**The canvas is the complete edge editor.** Create, inspect, reconnect, and disconnect mappings on the graph. Pinning enables strand selection and removal. It never opens a sidebar, bottom sheet, inspector, auxiliary tab, or modal.

## Circular nodes

- Use the same circular body for tools, plain inputs and outputs, BIDS inputs, standard templates, custom workflows, and pipelines. Preserve type-specific actions. Use the reference’s neutral silver (`#C9C9C9`) across all node faces with barely perceptible shading. Separate each face from its gray port ring with a charcoal edge. Fill connected port dots with pale silver and draw resting wires in gray. Keep type color on the fine rim only, using jade for I/O and templates, copper for custom workflows, and cyan for pipelines. Use a brighter blue for active wiring, selection, and keyboard focus. Set the centered title in niBuild’s medium-weight monospace face with charcoal ink. Use the same font for counts, version tags, node actions, and port names. Keep secondary text smaller and quieter. Truncate long names with an ellipsis and show the full name on hover. Place the existing scatter, conditional, and other status badges in a centered row directly below the title. Keep badges inside the body, clear of port dots and labels. Omit the permanent IN and OUT captions. The left and right halves of the ring identify inputs and outputs when wiring.
- On direct node hover, show the configured Docker image tag as small, muted monospace text beneath the title and badges, for example `:latest`. Give it no badge, border, icon, or version prefix. Keep the name, node size, and wire anchors stationary. Hide the tag again when the pointer leaves, even if the node remains selected, its Params are open, or a connected edge is pinned.
- Keyboard focus within the node and tapping the node on touchscreens provide the same reveal. Moving focus or tapping elsewhere dismisses the tag. Omit it for tools without a Docker image. Truncate long tags within the circle and expose the full value in Params and to assistive technology. The tag is read-only on the canvas.
- Center **Params** and **Info** in a row above the ring. Center **+ Input** and **+ Output** below it. Use equal button sizes, column gaps, and clearance from the ring at every zoom. A single available action is centered in its own row. Reveal the row on node hover, focus, or tap, leaving the port halves free. **Params** and double-clicking the body open the existing Params sidebar for that tool, where the Docker tag can be edited. **Info** opens a dismissible description anchored to the node when tool information exists. Inspecting a connection on its own reveals neither the action row nor the tag.

![Five connected radial nodes at default zoom, with a BIDS reference feeding FLIRT and both status badges beneath its title.](images/radial-workflow.png)

## What the canvas reveals

| Interaction | Visible details |
| --- | --- |
| At rest | Every node shows its ring, including an unconnected node. Each saved mapping has a visible strand between its dots. Label each distinct connected port once. |
| Hover, focus, or tap a node | Show the node’s actions and the applicable **+ Input** and **+ Output** controls. Leave unused ports in the picker. |
| Hover or focus a dot | Show its full name, type, and description at the dot. A connected output remains available for another wire. |
| Approach a strand | Emphasize its endpoints while keeping other connections and labels readable. |
| Click, tap, or activate a connection with the keyboard | Pin the group for inspection and removal of individual mappings. A dot disappears only when its last mapping is removed. Its node retains the ring. |

### Port labels

- Anchor the text to the **port dot** in screen coordinates. On an output, start the text just to the right of the dot. On an input, end the text just to the left. Aim for a 4–6 CSS pixel gap from the dot’s edge and place the text just above the wire so the stroke stays visible. Keep this spacing consistent when zooming. Never center a port name over the node or along a strand.
- Use the exact port name once, in small, readable, regular-weight text. Omit node names, direction prefixes, badges, and arrows from the label. If a tooltip is open, its heading serves as the port label. Keep types and descriptions in the tooltip and picker.
- Following a strand emphasizes its two endpoint names while the group’s other labels remain readable. Inspecting a shared dot shows its name once and highlights its connected strands. During wiring, label the starting dot and the current candidate dot. Keep all saved names visible when inspection ends, including after releasing a pin.
- If labels collide with each other, a node, or the viewport edge, try the other side of the wire vertically while staying beside the same dot. If space is still tight, shorten the label with an ellipsis or use another text row beside the same dot. Each endpoint must still expose its full name through direct inspection or keyboard focus, and a focused strand must announce both endpoints. Never move dots or substitute a label at the midpoint to make text fit.

### Reading and pinning a group

- Run a smooth curve between each pair of dots. An output feeding three inputs has one source dot and three strands. Leave the space between the nodes clear of port names at every zoom level.
- Following a strand emphasizes its endpoints and softens the other strands. Space saved ports evenly along each semicircle, with equal angular gaps at the poles. A single port sits at the midline, two sit at ±30°, and three at −45°, 0°, and +45°. Rebalance only after an edit. Keep positions fixed while inspecting or wiring. Show the add-port controls when interacting with a node or making a wire. Inspecting a line leaves node actions hidden.
- Click or tap a connection to pin it. Enter or Space on the focused connection does the same. A second group can be pinned independently for comparison. Keep the strands individually visible before and after pinning. Omit the count and any separate unpin control.
- To disconnect, pin the group and select the individual strand or its visible destination label when that label identifies a single mapping. Highlight both endpoints and show one **Disconnect** action beside that strand. Only one strand is selected across the canvas. Never show a list of removals on pin, and never remove a whole group through the strand action. On a focused pinned connection, Up and Down select a strand by its endpoint names. Delete removes only the selected strand.
- Click or tap a selected strand again to release just its group. Enter or Space toggles the focused connection. Escape cancels the current wire, clears the selected strand, or releases the focused or most recently pinned group, in that order. Clicking empty canvas clears all pins and selection. None of these gestures changes the graph.

## Picking a port and making a connection

1. Open a temporary picker anchored to the node inside the canvas using **+ Input**, **+ Output**, or **T** over the relevant ring half. Close it after choosing a port. It needs no dedicated application region. For keyboard use, T on a focused side control or dot opens that side. At the node center during a connection, default to the complementary side. Never intercept typed letters in an editable field.
2. Show the full searchable, scrollable list for that node and side, including optional parameters. Display each port’s name, type, description, and connected state. Match both names and descriptions. Prioritize compatible choices during a connection and keep incompatible choices available for explanation.
3. Selecting a starting row arms a wire that follows the pointer after release. Show a temporary dot only if the port has no saved connection. Clicking a visible dot can start the same interaction. Pressing and dragging a visible dot also works. Either gesture may start at an input or an output.
4. Keep the starting ring visible. Reveal the destination’s picker controls as the pointer approaches. Keep existing dot positions fixed until the gesture ends. A temporary port uses a free position without re-spacing its neighbors.
5. Finish by choosing a destination dot or picker row. A held drag can finish by releasing directly on the row. Scrolling a picker never zooms the canvas. A valid completion is one undoable edit, regardless of which end was chosen first. Briefly show the completed strand.
6. Use the existing compatibility, extension, and scatter/gather rules for both entry paths. Explain an incompatible choice and leave saved mappings unchanged. Escape discards the wire and its temporary dot. Compare exact duplicates before checking for occupied inputs. Highlight an existing duplicate without changing the count or adding an undo entry. To reconnect a single-source input, wire the new source to the occupied dot or picker row. Show the old and new source names with **Replace** and **Keep existing** at that input on the canvas. Preserve supported multi-source behavior.

Opening a picker or choosing a starting port is transient. Only a successful connection makes a port and its label persistent. Derive dots from distinct (node, side, port) identities and strands from directed output/input pairs. Preserve older saved edge identities when grouping parallel edges for display. Hover, pin, and picker state must not alter exported CWL.

## Dismissal and accessibility

Treat each node, its ring, labels, picker, and intervening gaps as one hover area. A connection under inspection also owns the entire space between its strands, its endpoint dots, and their labels. Keep the inspection active while the pointer is anywhere in that area, even when stationary. Allow about 350 ms to re-enter a connection after leaving its outline, or 250 ms for a node. Re-entry cancels dismissal. Center side pickers and replacement prompts vertically on their node. Center the Info card above or below the action rows when space permits. Fall back to another side or clamp within the canvas at its edges. Preserve active connection details, pinned inspection, and details containing keyboard focus. Closing a picker or leaving a node never changes saved mappings.

Make hover actions available by keyboard and tap. Support focusable node bodies and lines, arrow navigation and Enter in the picker, tap-to-start/tap-to-finish wiring, and Escape to cancel. Return keyboard focus to a meaningful node or control after dismissal. Indicate warnings, replacement, and duplicates with text as well as visual feedback.

## Acceptance and rollout

- Check BET at rest, on hover, and after leaving it selected. The name stays centered and `:latest` appears only during direct inspection. Edit the tag in Params and verify that the next reveal shows the saved value. Repeat with keyboard focus, touch, and a long tag. Confirm that hovering or pinning only an edge leaves both tags hidden.

- Inspect the single BET → fslmaths connection. Verify that `brain_extraction` begins beside BET’s right-hand dot and `input` ends beside fslmaths’ left-hand dot. Neither appears above the node body or midway along the wire. Repeat at a narrow width and reduced zoom. Check that a crowded label can be recovered at its own dot.
- Choose **+ Output → brain_mask**, move to the input half of fslmaths, press **T**, and choose `mas`. Reuse `brain_mask` for a third input such as `mul_file`. Move away and verify **three simultaneous strands, two BET output dots, and three fslmaths input dots**. Both mask strands must use exactly the same starting coordinates. Verify all five endpoint names appear immediately, with `brain_mask` shown once. Move into a gap between strands and pause. The group must stay open. Follow the strand to `mas` and verify `brain_mask` and `mas` are emphasized while the other names remain visible.
- Repeat the third mapping and verify its highlight and an unchanged count of **3**. Pin the group and remove just that strand. The mask dot must remain while the other mask mapping exists. Undo, save, reopen, and compare CWL with the equivalent workflow built in the existing editor.
- Pin two different groups. Both remain pinned, no panel opens, and the canvas viewport keeps its size. Select and disconnect one strand on the graph. The other group keeps its pin and its mappings.
- Exercise an unconnected node, a reverse-start gesture, direct pointer release on a hidden picker row, cancellation of a newly selected port, an incompatible drop, and replacement confirmation and cancellation. Check keyboard-only and touch completion, including dismissing a pinned group.
- Deliver inspection first, then wire creation and the picker. Try both an ordinary tool and the 80-input fslmaths node in a roughly ten-node workflow at several zoom levels. Tune hit areas and label spacing there. Retire the mapping modal after these paths reach parity.

- Verify the ring and distinct color families for every node type. Check a long tool title and a tool with both scatter and conditional badges. Read a chain of at least five connected nodes at default zoom without hovering. Wire plain input, BIDS, custom workflow, and output nodes to tools, compare generated CWL with the pre-redesign workflow, and undo and redo both node and edge creation.
