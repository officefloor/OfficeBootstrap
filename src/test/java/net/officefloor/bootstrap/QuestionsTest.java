package net.officefloor.bootstrap;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

import org.junit.jupiter.api.Test;

/**
 * <p>
 * Tests the questions published beside the configuration, which OfficeAssistant
 * downloads when a change starts, so a mistake in them is never published.
 * <p>
 * OfficeBootstrap only publishes them. OfficeAssistant reads them.
 */
public class QuestionsTest {

	/**
	 * Questions published at <code>bootstrap.officefloor.net</code>.
	 */
	public static final Path PUBLISHED = Path.of("site/questions.json");

	/**
	 * Where OfficeAssistant downloads them from.
	 */
	public static final String ADDRESS = "https://bootstrap.officefloor.net/questions.json";

	/**
	 * Format of a question's identifier.
	 */
	private static final Pattern ID = Pattern.compile("[a-z][a-z0-9]*");

	@Test
	@SuppressWarnings("unchecked")
	public void published() throws Exception {
		Map<String, Object> questions = (Map<String, Object>) Json.read(Files.readString(PUBLISHED));
		assertEquals(1L, ((Number) questions.get("version")).longValue(), "Format Office Assistant reads");

		Map<String, Object> sets = (Map<String, Object>) questions.get("sets");
		assertEquals(Set.of("project", "change"), sets.keySet(), "A new project's set, and a change's");
		for (Map.Entry<String, Object> set : sets.entrySet()) {
			Map<String, Object> values = (Map<String, Object>) set.getValue();
			String name = set.getKey();
			assertTrue(text(values.get("title")), name + " needs a title");

			List<Object> guidance = (List<Object>) values.get("guidance");
			assertFalse(guidance.isEmpty(), name + " needs guidance for the AI");
			guidance.forEach((line) -> assertTrue(text(line), name + " guidance must be lines of text"));

			List<Object> asked = (List<Object>) values.get("questions");
			assertFalse(asked.isEmpty(), name + " needs questions");
			Set<String> ids = new HashSet<>();
			for (Object question : asked) {
				Map<String, Object> each = (Map<String, Object>) question;
				String id = (String) each.get("id");
				assertTrue((id != null) && ID.matcher(id).matches(), name + " has a question without a plain id");
				assertTrue(ids.add(id), name + " repeats the question " + id);
				assertTrue(text(each.get("text")), name + " question " + id + " needs its text");
			}
		}

		// The project is renamed from the answer to this
		List<Object> project = (List<Object>) ((Map<String, Object>) sets.get("project")).get("questions");
		assertTrue(project.stream().anyMatch((question) -> "name".equals(((Map<String, Object>) question).get("id"))),
				"A new project asks its name");
	}

	@Test
	public void givenToOfficeAssistant() throws Exception {
		List<String> published = officeAssistant(ConfigurationTest.PUBLISHED).runArguments();
		assertTrue(published.contains("OFFICEASSISTANT_QUESTIONS=" + ADDRESS), "Published downloads them");
		assertPerson(published);

		// Locally, the questions in this repository, so a change is tried unpublished
		List<String> local = officeAssistant(ConfigurationTest.LOCAL).runArguments();
		assertTrue(local.contains("{configurationFolder}/../site/questions.json:/opt/officeassistant/questions.json:ro"),
				"Local mounts this repository's questions");
		assertTrue(local.contains("OFFICEASSISTANT_QUESTIONS=/opt/officeassistant/questions.json"));
		assertPerson(local);
	}

	private static void assertPerson(List<String> runArguments) {
		assertTrue(runArguments.contains("OFFICEASSISTANT_PERSON_LOGIN={userName}"), "Gives the person's login");
		assertTrue(runArguments.contains("OFFICEASSISTANT_PERSON_NAME={userFullName}"), "Gives the person's name");
	}

	private static Configuration.Container officeAssistant(Path file) throws Exception {
		return Configuration.read(Files.readString(file)).containers().stream()
				.filter((container) -> "officeassistant".equals(container.id())).findFirst().orElseThrow();
	}

	private static boolean text(Object value) {
		return (value instanceof String text) && !text.isBlank();
	}

}
