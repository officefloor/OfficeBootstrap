package net.officefloor.bootstrap;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * <p>
 * The person's answers, kept in <code>~/.officeassistant/settings.json</code>
 * so they are not asked again.
 * <p>
 * Never holds secrets.
 */
public class UserSettings {

	/**
	 * Folder of OfficeAssistant's own files in the person's home.
	 */
	public static final String FOLDER = ".officeassistant";

	/**
	 * File of the settings.
	 */
	public static final String FILE = "settings.json";

	/**
	 * File keeping the last configuration that was read, for when the internet
	 * is not available.
	 */
	public static final String CONFIGURATION_FILE = "configuration.json";

	/**
	 * Obtains the folder of OfficeAssistant's own files.
	 *
	 * @param home Person's home.
	 * @return Folder.
	 */
	public static Path folder(Path home) {
		return home.resolve(FOLDER);
	}

	/**
	 * Loads the settings.
	 *
	 * @param home Person's home.
	 * @return {@link UserSettings}, empty if none yet or unreadable.
	 */
	@SuppressWarnings("unchecked")
	public static UserSettings load(Path home) {
		Path file = folder(home).resolve(FILE);
		Map<String, Object> values = new LinkedHashMap<>();
		if (Files.isRegularFile(file)) {
			try {
				Object read = Json.read(Files.readString(file, StandardCharsets.UTF_8));
				if (read instanceof Map) {
					values.putAll((Map<String, Object>) read);
				}
			} catch (IOException | Json.JsonException ex) {
				// Start again, as the person is simply asked again
			}
		}
		return new UserSettings(file, values);
	}

	/**
	 * File of the settings.
	 */
	private final Path file;

	/**
	 * Values.
	 */
	private final Map<String, Object> values;

	private UserSettings(Path file, Map<String, Object> values) {
		this.file = file;
		this.values = values;
	}

	/**
	 * Obtains the tool chosen for a group.
	 *
	 * @param group Identifier of the group of tools.
	 * @return Identifier of the tool, or <code>null</code> if not yet chosen.
	 */
	public String getTool(String group) {
		Object tools = this.values.get("tools");
		Object tool = (tools instanceof Map<?, ?> map) ? map.get(group) : null;
		return (tool instanceof String text) ? text : null;
	}

	/**
	 * Keeps the tool chosen for a group, and that the person no longer declines
	 * it.
	 *
	 * @param group Identifier of the group of tools.
	 * @param tool  Identifier of the tool.
	 */
	public void setTool(String group, String tool) {
		Map<String, Object> tools = new LinkedHashMap<>();
		if (this.values.get("tools") instanceof Map<?, ?> map) {
			map.forEach((key, value) -> tools.put(String.valueOf(key), value));
		}
		tools.put(group, tool);
		this.values.put("tools", tools);
		if (this.values.get("declined") instanceof List<?> list) {
			List<Object> declined = new ArrayList<>(list);
			declined.remove(group);
			this.values.put("declined", declined);
		}
		this.save();
	}

	/**
	 * Obtains the container chosen for a group.
	 *
	 * @param group Identifier of the group, such as <code>ai</code>.
	 * @return Identifier of the container, or <code>null</code> if not yet
	 *         chosen.
	 */
	public String getChoice(String group) {
		Object choices = this.values.get("choices");
		Object choice = (choices instanceof Map<?, ?> map) ? map.get(group) : null;
		return (choice instanceof String text) ? text : null;
	}

	/**
	 * Keeps the container chosen for a group.
	 *
	 * @param group Identifier of the group, such as <code>ai</code>.
	 * @param choice Identifier of the container.
	 */
	public void setChoice(String group, String choice) {
		Map<String, Object> choices = new LinkedHashMap<>();
		if (this.values.get("choices") instanceof Map<?, ?> map) {
			map.forEach((key, value) -> choices.put(String.valueOf(key), value));
		}
		choices.put(group, choice);
		this.values.put("choices", choices);
		this.save();
	}

	/**
	 * Determines whether the person agreed to these terms.
	 *
	 * @param terms Terms.
	 * @return <code>true</code> if agreed to these terms, and not since changed.
	 */
	public boolean isAgreed(Configuration.Terms terms) {
		return fingerprint(terms).equals(this.values.get("terms"));
	}

	/**
	 * Keeps that the person agreed to these terms.
	 *
	 * @param terms Terms.
	 */
	public void agree(Configuration.Terms terms) {
		this.values.put("terms", fingerprint(terms));
		this.save();
	}

	/**
	 * Obtains the fingerprint of the terms, so a change to them is asked again.
	 *
	 * @param terms Terms.
	 * @return SHA 256 of the terms.
	 */
	private static String fingerprint(Configuration.Terms terms) {
		try {
			return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
					.digest((terms.text() + "\n" + terms.link()).getBytes(StandardCharsets.UTF_8)));
		} catch (NoSuchAlgorithmException ex) {
			throw new IllegalStateException("SHA-256 is always available", ex);
		}
	}

	/**
	 * Keeps what is being installed as the computer restarts, so the person is
	 * not asked to approve it again.
	 *
	 * @param component Identifier of what is being installed.
	 */
	public void carryOnAfterRestart(String component) {
		this.values.put("carryOn", component);
		this.save();
	}

	/**
	 * Takes whether this was being installed as the computer restarted.
	 *
	 * @param component Identifier of what is to be installed.
	 * @return <code>true</code> if already approved, before restarting.
	 */
	public boolean takeCarryOn(String component) {
		if (!component.equals(this.values.get("carryOn"))) {
			return false;
		}
		this.values.remove("carryOn");
		this.save();
		return true;
	}

	/**
	 * Keeps that the person approved installing something, as they change one of
	 * their computer's settings first. Unlike {@link #carryOnAfterRestart(String)},
	 * the computer may still need to restart after it.
	 *
	 * @param component Identifier of what is being installed.
	 */
	public void keepApproved(String component) {
		this.values.put("approved", component);
		this.save();
	}

	/**
	 * Takes whether the person approved this before changing a setting.
	 *
	 * @param component Identifier of what is to be installed.
	 * @return <code>true</code> if already approved.
	 */
	public boolean takeApproved(String component) {
		if (!component.equals(this.values.get("approved"))) {
			return false;
		}
		this.values.remove("approved");
		this.save();
		return true;
	}

	/**
	 * Determines whether the person said no to an optional tool.
	 *
	 * @param group Identifier of the group of tools.
	 * @return <code>true</code> if declined.
	 */
	public boolean isDeclined(String group) {
		Object declined = this.values.get("declined");
		return (declined instanceof List<?> list) && list.contains(group);
	}

	/**
	 * Keeps that the person said no to an optional tool.
	 *
	 * @param group Identifier of the group of tools.
	 */
	public void decline(String group) {
		List<Object> declined = new ArrayList<>();
		if (this.values.get("declined") instanceof List<?> list) {
			declined.addAll(list);
		}
		if (!declined.contains(group)) {
			declined.add(group);
		}
		this.values.put("declined", declined);
		this.save();
	}

	private void save() {
		try {
			Files.createDirectories(this.file.getParent());
			Files.writeString(this.file, Json.write(this.values), StandardCharsets.UTF_8);
		} catch (IOException ex) {
			// Only means the person is asked again next time
		}
	}

}
