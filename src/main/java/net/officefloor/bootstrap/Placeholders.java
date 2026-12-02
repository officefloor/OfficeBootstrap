package net.officefloor.bootstrap;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * <p>
 * Values put into the configuration's text, such as <code>{home}</code> and
 * <code>{engine}</code>.
 * <p>
 * A list value is spliced into a command where an argument is exactly
 * <code>{name...}</code>, such as an MCP server's command after
 * <code>--</code>.
 */
public class Placeholders {

	/**
	 * Pattern of a placeholder.
	 */
	private static final Pattern PLACEHOLDER = Pattern.compile("\\{([a-zA-Z][a-zA-Z0-9.]*)\\}");

	/**
	 * Pattern of an argument spliced with a list.
	 */
	private static final Pattern SPLICE = Pattern.compile("\\{([a-zA-Z][a-zA-Z0-9.]*)\\.\\.\\.\\}");

	/**
	 * Values, each a {@link String} or a {@link List} of {@link String}.
	 */
	private final Map<String, Object> values = new HashMap<>();

	/**
	 * Specifies a text value.
	 *
	 * @param name  Name.
	 * @param value Value.
	 * @return <code>this</code>.
	 */
	public Placeholders put(String name, String value) {
		this.values.put(name, value);
		return this;
	}

	/**
	 * Specifies a list value.
	 *
	 * @param name  Name.
	 * @param value Value.
	 * @return <code>this</code>.
	 */
	public Placeholders put(String name, List<String> value) {
		this.values.put(name, List.copyOf(value));
		return this;
	}

	/**
	 * Determines whether a value is specified.
	 *
	 * @param name Name.
	 * @return <code>true</code> if specified.
	 */
	public boolean has(String name) {
		return this.values.containsKey(name);
	}

	/**
	 * Copies these placeholders, so values for one step do not leak to others.
	 *
	 * @return Copy.
	 */
	public Placeholders copy() {
		Placeholders copy = new Placeholders();
		copy.values.putAll(this.values);
		return copy;
	}

	/**
	 * Puts the values into text.
	 *
	 * @param text Text.
	 * @return Text with its values.
	 * @throws IllegalArgumentException If a placeholder has no value.
	 */
	public String expand(String text) {
		Matcher matcher = PLACEHOLDER.matcher(text);
		StringBuilder result = new StringBuilder();
		while (matcher.find()) {
			Object value = this.values.get(matcher.group(1));
			if (!(value instanceof String)) {
				throw new IllegalArgumentException("No value for {" + matcher.group(1) + "} in: " + text);
			}
			matcher.appendReplacement(result, Matcher.quoteReplacement((String) value));
		}
		matcher.appendTail(result);
		return result.toString();
	}

	/**
	 * Puts the values into a command, splicing in lists.
	 *
	 * @param arguments Arguments of the command.
	 * @return Command with its values.
	 */
	public List<String> expand(List<String> arguments) {
		List<String> result = new ArrayList<>();
		for (String argument : arguments) {
			Matcher splice = SPLICE.matcher(argument);
			if (splice.matches()) {
				Object value = this.values.get(splice.group(1));
				if (!(value instanceof List<?> list)) {
					throw new IllegalArgumentException("No list for " + argument);
				}
				for (Object item : list) {
					result.add((String) item);
				}
			} else {
				result.add(this.expand(argument));
			}
		}
		return result;
	}

	/**
	 * Puts the values into a JSON value, such as an entry merged into an agent's
	 * settings file.
	 *
	 * @param value JSON value.
	 * @return JSON value with its values.
	 */
	@SuppressWarnings("unchecked")
	public Object expandJson(Object value) {
		if (value instanceof String text) {
			return this.expand(text);
		} else if (value instanceof List<?> list) {
			List<Object> result = new ArrayList<>();
			for (Object item : list) {
				if ((item instanceof String text) && SPLICE.matcher(text).matches()) {
					result.addAll(this.expand(List.of(text)));
				} else {
					result.add(this.expandJson(item));
				}
			}
			return result;
		} else if (value instanceof Map<?, ?> map) {
			Map<String, Object> result = new LinkedHashMap<>();
			for (Map.Entry<String, Object> entry : ((Map<String, Object>) map).entrySet()) {
				result.put(this.expand(entry.getKey()), this.expandJson(entry.getValue()));
			}
			return result;
		}
		return value;
	}

}
