package net.officefloor.bootstrap;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * <p>
 * Small JSON reader and writer, so the program needs no library.
 * <p>
 * Objects are read as {@link LinkedHashMap}, keeping their order, arrays as
 * {@link List}, numbers as {@link Long} or {@link BigDecimal}, and the rest as
 * {@link String}, {@link Boolean} and <code>null</code>.
 */
public final class Json {

	/**
	 * Failure reading JSON.
	 */
	public static class JsonException extends RuntimeException {

		private static final long serialVersionUID = 1L;

		/**
		 * Instantiate.
		 *
		 * @param message Message.
		 */
		public JsonException(String message) {
			super(message);
		}
	}

	/**
	 * Reads JSON.
	 *
	 * @param text Text of the JSON.
	 * @return Value read.
	 * @throws JsonException If not valid JSON.
	 */
	public static Object read(String text) throws JsonException {
		Json reader = new Json(text);
		reader.skipSpace();
		Object value = reader.value();
		reader.skipSpace();
		if (reader.position < text.length()) {
			throw reader.failure("Unexpected text after the JSON");
		}
		return value;
	}

	/**
	 * Writes JSON, indented with tabs for people to read.
	 *
	 * @param value Value to write.
	 * @return JSON text.
	 */
	public static String write(Object value) {
		StringBuilder out = new StringBuilder();
		write(value, out, 0);
		return out.append('\n').toString();
	}

	private static void write(Object value, StringBuilder out, int depth) {
		if (value == null) {
			out.append("null");
		} else if (value instanceof String text) {
			writeString(text, out);
		} else if ((value instanceof Boolean) || (value instanceof Number)) {
			out.append(value);
		} else if (value instanceof Map<?, ?> map) {
			if (map.isEmpty()) {
				out.append("{}");
				return;
			}
			out.append("{\n");
			boolean isFirst = true;
			for (Map.Entry<?, ?> entry : map.entrySet()) {
				if (!isFirst) {
					out.append(",\n");
				}
				isFirst = false;
				out.append("\t".repeat(depth + 1));
				writeString(String.valueOf(entry.getKey()), out);
				out.append(": ");
				write(entry.getValue(), out, depth + 1);
			}
			out.append('\n').append("\t".repeat(depth)).append('}');
		} else if (value instanceof List<?> list) {
			if (list.isEmpty()) {
				out.append("[]");
				return;
			}
			out.append("[\n");
			for (int i = 0; i < list.size(); i++) {
				if (i > 0) {
					out.append(",\n");
				}
				out.append("\t".repeat(depth + 1));
				write(list.get(i), out, depth + 1);
			}
			out.append('\n').append("\t".repeat(depth)).append(']');
		} else {
			throw new IllegalArgumentException("Can not write " + value.getClass().getName() + " as JSON");
		}
	}

	private static void writeString(String text, StringBuilder out) {
		out.append('"');
		for (int i = 0; i < text.length(); i++) {
			char c = text.charAt(i);
			switch (c) {
			case '"' -> out.append("\\\"");
			case '\\' -> out.append("\\\\");
			case '\n' -> out.append("\\n");
			case '\r' -> out.append("\\r");
			case '\t' -> out.append("\\t");
			case '\b' -> out.append("\\b");
			case '\f' -> out.append("\\f");
			default -> {
				if (c < 0x20) {
					out.append(String.format("\\u%04x", (int) c));
				} else {
					out.append(c);
				}
			}
			}
		}
		out.append('"');
	}

	/**
	 * Text being read.
	 */
	private final String text;

	/**
	 * Position in the text.
	 */
	private int position = 0;

	private Json(String text) {
		this.text = text;
	}

	private JsonException failure(String message) {
		int line = 1;
		for (int i = 0; (i < this.position) && (i < this.text.length()); i++) {
			if (this.text.charAt(i) == '\n') {
				line++;
			}
		}
		return new JsonException(message + " on line " + line);
	}

	private void skipSpace() {
		while ((this.position < this.text.length()) && Character.isWhitespace(this.text.charAt(this.position))) {
			this.position++;
		}
	}

	private char peek() {
		if (this.position >= this.text.length()) {
			throw this.failure("JSON ends too soon");
		}
		return this.text.charAt(this.position);
	}

	private void expect(char c) {
		if (this.peek() != c) {
			throw this.failure("Expected '" + c + "' but found '" + this.peek() + "'");
		}
		this.position++;
	}

	private Object value() {
		char c = this.peek();
		switch (c) {
		case '{':
			return this.object();
		case '[':
			return this.array();
		case '"':
			return this.string();
		case 't':
			this.word("true");
			return Boolean.TRUE;
		case 'f':
			this.word("false");
			return Boolean.FALSE;
		case 'n':
			this.word("null");
			return null;
		default:
			if ((c == '-') || Character.isDigit(c)) {
				return this.number();
			}
			throw this.failure("Unexpected '" + c + "'");
		}
	}

	private void word(String word) {
		if (!this.text.startsWith(word, this.position)) {
			throw this.failure("Expected " + word);
		}
		this.position += word.length();
	}

	private Map<String, Object> object() {
		this.expect('{');
		Map<String, Object> object = new LinkedHashMap<>();
		this.skipSpace();
		if (this.peek() == '}') {
			this.position++;
			return object;
		}
		while (true) {
			this.skipSpace();
			String key = this.string();
			this.skipSpace();
			this.expect(':');
			this.skipSpace();
			if (object.containsKey(key)) {
				throw this.failure("Name '" + key + "' given twice");
			}
			object.put(key, this.value());
			this.skipSpace();
			if (this.peek() == ',') {
				this.position++;
				continue;
			}
			this.expect('}');
			return object;
		}
	}

	private List<Object> array() {
		this.expect('[');
		List<Object> array = new ArrayList<>();
		this.skipSpace();
		if (this.peek() == ']') {
			this.position++;
			return array;
		}
		while (true) {
			this.skipSpace();
			array.add(this.value());
			this.skipSpace();
			if (this.peek() == ',') {
				this.position++;
				continue;
			}
			this.expect(']');
			return array;
		}
	}

	private String string() {
		this.expect('"');
		StringBuilder value = new StringBuilder();
		while (true) {
			char c = this.peek();
			this.position++;
			if (c == '"') {
				return value.toString();
			} else if (c == '\\') {
				char escaped = this.peek();
				this.position++;
				switch (escaped) {
				case '"' -> value.append('"');
				case '\\' -> value.append('\\');
				case '/' -> value.append('/');
				case 'b' -> value.append('\b');
				case 'f' -> value.append('\f');
				case 'n' -> value.append('\n');
				case 'r' -> value.append('\r');
				case 't' -> value.append('\t');
				case 'u' -> {
					if (this.position + 4 > this.text.length()) {
						throw this.failure("Incomplete \\u escape");
					}
					try {
						value.append((char) Integer.parseInt(this.text.substring(this.position, this.position + 4), 16));
					} catch (NumberFormatException ex) {
						throw this.failure("Invalid \\u escape");
					}
					this.position += 4;
				}
				default -> throw this.failure("Invalid escape \\" + escaped);
				}
			} else if (c < 0x20) {
				throw this.failure("Control character in text");
			} else {
				value.append(c);
			}
		}
	}

	private Object number() {
		int start = this.position;
		if (this.peek() == '-') {
			this.position++;
		}
		while ((this.position < this.text.length())
				&& ("0123456789.eE+-".indexOf(this.text.charAt(this.position)) >= 0)) {
			this.position++;
		}
		String number = this.text.substring(start, this.position);
		try {
			if (number.matches("-?\\d+")) {
				return Long.parseLong(number);
			}
			return new BigDecimal(number);
		} catch (NumberFormatException ex) {
			throw this.failure("Invalid number " + number);
		}
	}

}
