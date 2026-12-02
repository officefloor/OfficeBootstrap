package net.officefloor.bootstrap;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.math.BigDecimal;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

/**
 * Tests {@link Json}.
 */
public class JsonTest {

	@Test
	public void values() {
		assertEquals("text", Json.read("\"text\""));
		assertEquals(12L, Json.read("12"));
		assertEquals(-3L, Json.read("-3"));
		assertEquals(new BigDecimal("1.5e3"), Json.read("1.5e3"));
		assertEquals(Boolean.TRUE, Json.read("true"));
		assertEquals(Boolean.FALSE, Json.read(" false "));
		assertEquals(null, Json.read("null"));
		assertEquals(List.of(), Json.read("[]"));
		assertEquals(Map.of(), Json.read("{}"));
	}

	@Test
	public void nested() {
		Object read = Json.read("{ \"a\": [1, \"b\", { \"c\": null }], \"d\": { } }");
		Map<String, Object> c = new LinkedHashMap<>();
		c.put("c", null);
		assertEquals(Map.of("a", Arrays.asList(1L, "b", c), "d", Map.of()), read);
	}

	@Test
	public void keepsOrder() {
		@SuppressWarnings("unchecked")
		Map<String, Object> read = (Map<String, Object>) Json.read("{\"z\":1,\"a\":2,\"m\":3}");
		assertEquals(List.of("z", "a", "m"), List.copyOf(read.keySet()));
	}

	@Test
	public void escapes() {
		assertEquals("a\"b\\c/d\n\t\u00e9", Json.read("\"a\\\"b\\\\c\\/d\\n\\t\\u00e9\""));
	}

	@Test
	public void roundTrip() {
		Map<String, Object> value = new LinkedHashMap<>();
		value.put("text", "line\nwith \"quotes\"");
		value.put("number", 7L);
		value.put("list", List.of(true, "x", Map.of("k", "v")));
		value.put("empty", List.of());
		value.put("nothing", null);
		String written = Json.write(value);
		assertEquals(value, Json.read(written));
		assertTrue(written.contains("\t\"text\""), "Should be indented with tabs: " + written);
	}

	@Test
	public void invalid() {
		for (String text : new String[] { "", "{", "[1,]", "{\"a\" 1}", "tru", "\"open", "1 2", "{\"a\":1,\"a\":2}",
				"\"bad \\x\"" }) {
			assertThrows(Json.JsonException.class, () -> Json.read(text), "Should refuse: " + text);
		}
	}

	@Test
	public void saysWhichLine() {
		Json.JsonException failure = assertThrows(Json.JsonException.class, () -> Json.read("{\n\"a\": 1,\n}"));
		assertTrue(failure.getMessage().contains("line 3"), failure.getMessage());
	}

}
