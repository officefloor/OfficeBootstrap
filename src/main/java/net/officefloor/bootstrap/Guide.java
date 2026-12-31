package net.officefloor.bootstrap;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * What the person does themselves in the settings shown as their computer
 * starts, as no program can change them. It is in the configuration, by make of
 * computer, so the words improve without a new program.
 *
 * @param title Title, in plain words.
 * @param text  What to know first, a paragraph each.
 * @param make  Whose steps these are, such as "On an HP computer".
 * @param steps Steps, in order.
 * @param link  Address of the maker's own help.
 * @param key   Key opening the settings as the computer starts, for a computer
 *              Windows can not open them on.
 */
public record Guide(String title, List<String> text, String make, List<String> steps, String link, String key) {

	/**
	 * Name in the steps for what the setting is called, which differs by
	 * processor.
	 */
	private static final String SETTING = "{setting}";

	/**
	 * Creates the guide for a computer.
	 *
	 * @param guide    Guide in the configuration, already checked.
	 * @param computer What the computer said of itself: its make on the first
	 *                 line, then its processor. Empty if not known.
	 * @return {@link Guide}, being the general one if the make has none.
	 */
	@SuppressWarnings("unchecked")
	public static Guide create(Map<String, Object> guide, String computer) {
		String known = computer.strip().toLowerCase(Locale.ROOT);
		Map<String, Object> page = (Map<String, Object>) guide.get("otherwise");
		for (Map<String, Object> make : (List<Map<String, Object>>) guide.get("makes")) {
			if (((List<String>) make.get("startsWith")).stream()
					.anyMatch((start) -> known.startsWith(start.toLowerCase(Locale.ROOT)))) {
				page = make;
				break;
			}
		}

		// Both names when the processor is not known
		Map<String, Object> names = (Map<String, Object>) page.get("setting");
		List<String> setting = new ArrayList<>();
		names.forEach((processor, name) -> {
			if (known.contains(processor.toLowerCase(Locale.ROOT))) {
				setting.add((String) name);
			}
		});
		String name = (setting.size() == 1) ? setting.get(0)
				: String.join(", or ", names.values().stream().map(String.class::cast).toList());
		return new Guide((String) guide.get("title"), List.copyOf((List<String>) guide.get("text")),
				(String) page.get("name"),
				((List<String>) page.get("steps")).stream().map((step) -> step.replace(SETTING, name)).toList(),
				(String) page.get("link"), (String) page.get("key"));
	}

	/**
	 * Creates the guide for a computer whose settings Windows can not open, so
	 * the person opens them with its key.
	 *
	 * @return {@link Guide} starting with the key to press.
	 */
	public Guide byKey() {
		List<String> all = new ArrayList<>();
		all.add("As soon as your computer turns off and starts again, press " + this.key
				+ " again and again, about twice a second, until its settings open.");
		all.addAll(this.steps);
		return new Guide(this.title, this.text, this.make, all, this.link, this.key);
	}

}
