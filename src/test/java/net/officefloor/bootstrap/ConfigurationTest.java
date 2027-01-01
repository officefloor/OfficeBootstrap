package net.officefloor.bootstrap;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import net.officefloor.bootstrap.Configuration.ConfigurationException;

/**
 * Tests the {@link Configuration}, including the one published and the one for
 * trying locally.
 */
public class ConfigurationTest {

	/**
	 * Configuration published at <code>bootstrap.officefloor.net</code>.
	 */
	public static final Path PUBLISHED = Path.of("site/configuration.json");

	/**
	 * Configuration for trying locally.
	 */
	public static final Path LOCAL = Path.of("local/configuration.json");

	private static Configuration read(Path file) throws Exception {
		return Configuration.read(Files.readString(file));
	}

	@Test
	public void published() throws Exception {
		Configuration configuration = read(PUBLISHED);
		assertTrue(configuration.isFollowableBy(Version.get()), "This program must follow what is published");
		assertEquals("{home}/.officefloor/user", configuration.user());
		assertEquals("{home}/.officefloor/dev", configuration.dev());

		// One image, pinned, so everyone gets the same version
		assertEquals(List.of("officeassistant", "claude", "gemini", "openai"),
				configuration.containers().stream().map(Configuration.Container::id).toList());
		Configuration.Container officeAssistant = configuration.containers().get(0);
		assertTrue(officeAssistant.enabled());
		assertTrue(officeAssistant.required());
		assertTrue(officeAssistant.choice().isBlank(), "Office Assistant is always started");
		assertEquals("ghcr.io/officefloor/officeassistant:0.1.0", officeAssistant.image());
		assertTrue(officeAssistant.pull(), "People get the image the configuration names");
		assertTrue(officeAssistant.runArguments().contains("127.0.0.1:7878:7878"),
				"Only this computer may reach Office Assistant");
		assertTrue(officeAssistant.runArguments().contains("127.0.0.1:14500:14500"),
				"Only this computer may reach the browser's display");
		assertEquals(List.of("{home}/.officefloor/m2", "{home}/.officefloor/ai/claude/home",
				"{home}/.officefloor/ai/gemini/home", "{home}/.officefloor/ai/openai/home"), configuration.folders());
		assertTrue(officeAssistant.runArguments().contains("{home}/.officefloor/m2:/home/assistant/.m2"),
				"Components are downloaded once, into a folder of their own");

		// Docker first, and xpra to show the browser
		Configuration.Component docker = configuration.tools().get(0).options().get(0);
		assertEquals("docker", docker.id());
		assertTrue(docker.free());
		assertFalse(docker.installed().isEmpty(), "Docker can be started when it is not running");
		assertTrue(docker.installSteps("linux", "x64") != null, "Docker can be installed");
		assertEquals("xpra", configuration.tools().get(1).options().get(0).id());
		assertTrue(configuration.display().attach("mac", "arm64").contains("attach"));
		// On Linux through XWayland, so the application's window opens again in place
		assertTrue(configuration.display().attach("linux", "x64").contains("--env=GDK_BACKEND=x11"));
		assertFalse(configuration.display().attach("windows", "x64").contains("--env=GDK_BACKEND=x11"));
		// xpra's Windows download lacks a file OpenGL needs, so it warns of it otherwise
		assertTrue(configuration.display().attach("windows", "x64").contains("--opengl=no"));
		assertTrue(configuration.aiDisplay().attach("windows", "x64").contains("--opengl=no"));
		assertTrue(configuration.display().ready().startsWith("tcp://"), "Wait for the xpra server");
		assertTrue(configuration.display().readyCommand().contains("exec"),
				"Check the xpra server inside the container, not only the port Docker publishes");
	}

	@Test
	public void asksToAgreeToTheTerms() throws Exception {
		Configuration.Terms terms = read(PUBLISHED).terms();
		assertNotNull(terms, "The person agrees to the terms before anything is installed");
		assertTrue(terms.text().contains("as is"), terms.text());
		assertTrue(terms.text().contains("AWS account"), terms.text());
		assertTrue(terms.link().startsWith("https://"), terms.link());
	}

	@Test
	public void termsMustBeOverHttps() {
		String json = minimal(tool("{}", "{}")).replace("\"handover\"",
				"\"terms\": { \"text\": \"Terms\", \"link\": \"http://example.com\" }, \"handover\"");
		ConfigurationException failure = assertThrows(ConfigurationException.class, () -> Configuration.read(json));
		assertTrue(failure.getMessage().contains("https"), failure.getMessage());
		assertNull(Configuration.read(minimal(tool("{}", "{}"))).terms(), "Terms are optional");
	}

	@Test
	public void downloadsHaveValidAddresses() throws Exception {
		for (Path file : List.of(PUBLISHED, LOCAL)) {
			List<String> downloads = new ArrayList<>();
			findDownloads(Json.read(Files.readString(file)), downloads);
			assertFalse(downloads.isEmpty(), file + " downloads what it installs");
			for (String download : downloads) {
				// As the program reads it, so a space must be written %20
				URI address = assertDoesNotThrow(() -> URI.create(download), file + " downloads " + download);
				assertEquals("https", address.getScheme(), file + " downloads " + download);
			}
		}
	}

	private static void findDownloads(Object json, List<String> downloads) {
		if (json instanceof Map<?, ?> map) {
			if (map.get("download") instanceof String download) {
				downloads.add(download);
			}
			map.values().forEach((value) -> findDownloads(value, downloads));
		} else if (json instanceof List<?> list) {
			list.forEach((value) -> findDownloads(value, downloads));
		}
	}

	@Test
	public void windowsCommandsHaveNoDoubleQuotes() throws Exception {
		for (Path file : List.of(PUBLISHED, LOCAL)) {
			for (Configuration.ToolGroup group : read(file).tools()) {
				for (Configuration.Component component : group.options()) {
					List<Configuration.Step> steps = component.installSteps("windows", "x64");
					if (steps == null) {
						continue;
					}
					for (Configuration.Step step : steps) {
						// Java starts a program on Windows without escaping them, so the
						// program is given a broken command
						if (step.values().get("run") instanceof List<?> run) {
							run.forEach((argument) -> assertFalse(String.valueOf(argument).contains("\""),
									file + " has a double quote in " + argument));
						}
					}
				}
			}
		}
	}

	@Test
	public void everyAiHasItsOwnChatForHelp() throws Exception {
		for (Path file : List.of(PUBLISHED, LOCAL)) {
			read(file).containers().stream().filter((container) -> "ai".equals(container.choice()))
					.forEach((container) -> assertTrue(container.chat().startsWith("https://"), file + " " + container.id()));
		}
	}

	@Test
	@SuppressWarnings("unchecked")
	public void guidesEachMakeToVirtualisation() throws Exception {
		for (Path file : List.of(PUBLISHED, LOCAL)) {
			Map<String, Object> guide = read(file).tools().stream().flatMap((group) -> group.options().stream())
					.map((component) -> component.installSteps("windows", "x64")).filter(java.util.Objects::nonNull)
					.flatMap(List::stream).map((step) -> (Map<String, Object>) step.values().get("guides"))
					.filter(java.util.Objects::nonNull).map((guides) -> (Map<String, Object>) guides.get("2")).findFirst()
					.orElseThrow();
			// As Windows gives each make
			Map<String, String> makes = Map.of("HP", "HP", "Hewlett-Packard", "HP", "Dell Inc.", "Dell", "LENOVO", "Lenovo",
					"ASUSTeK COMPUTER INC.", "ASUS", "Acer", "Acer", "Micro-Star International Co., Ltd.", "your", "", "your");
			makes.forEach((said, name) -> {
				for (String processor : List.of("GenuineIntel", "AuthenticAMD")) {
					Guide shown = Guide.create(guide, said + "\r\n" + processor);
					assertTrue(shown.make().contains(name), said + " is shown " + shown.make());
					String steps = String.join(" ", shown.steps());
					assertFalse(steps.contains("{"), steps);
					assertEquals(processor.contains("AMD"), steps.contains("SVM") || steps.contains("AMD"), steps);
				}
			});
			assertFalse(String.join("", (List<String>) guide.get("computer")).contains("\""), "Broken on Windows");
		}
	}

	@Test
	public void tunesTheRelease() throws Exception {
		for (Path file : List.of(PUBLISHED, LOCAL, Path.of("e2e/build/configuration.template.json"))) {
			Configuration.Container officeAssistant = read(file).containers().stream()
					.filter((container) -> "officeassistant".equals(container.id())).findFirst().orElseThrow();
			List<String> runArguments = officeAssistant.runArguments();

			// The lines from which a change is warned of as large, a whole number
			String warnLines = value(runArguments, "OFFICEASSISTANT_RELEASE_WARN_LINES=");
			assertTrue(warnLines.matches("[1-9]\\d{0,6}"), file + " warns at " + warnLines);

			// The least severity followed up, as OfficeAssistant names them
			String followUp = value(runArguments, "OFFICEASSISTANT_RELEASE_FOLLOW_UP=");
			assertTrue(List.of("critical", "high", "medium", "low").contains(followUp),
					file + " follows up " + followUp);

			// The most lines final review's fixes may change, a whole number
			String fixLines = value(runArguments, "OFFICEASSISTANT_REVIEW_FIX_LINES=");
			assertTrue(fixLines.matches("[1-9]\\d{0,6}"), file + " limits fixes to " + fixLines);
		}
	}

	@Test
	public void tellsOfficeAssistantItsConfiguration() throws Exception {
		for (Path file : List.of(PUBLISHED, LOCAL, Path.of("e2e/build/configuration.template.json"))) {
			Configuration.Container officeAssistant = read(file).containers().stream()
					.filter((container) -> "officeassistant".equals(container.id())).findFirst().orElseThrow();
			List<String> runArguments = officeAssistant.runArguments();

			// Its own image, and the key the configuration is signed with
			assertEquals("{image}", value(runArguments, "OFFICEASSISTANT_IMAGE="), file.toString());
			assertEquals("{configurationKey}", value(runArguments, "OFFICEASSISTANT_CONFIGURATION_KEY="),
					file.toString());

			// Read again from where it was read, so a newer OfficeAssistant is found
			String configuration = value(runArguments, "OFFICEASSISTANT_CONFIGURATION=");
			if (file.equals(PUBLISHED)) {
				assertEquals("{configuration}", configuration);
			} else {
				// A file on this computer, so given to the container with its signature
				assertTrue(runArguments.contains("{configuration}:" + configuration + ":ro"), file.toString());
				assertTrue(runArguments.contains("{configuration}.sig:" + configuration + ".sig:ro"), file.toString());
			}
		}
	}

	private static String value(List<String> runArguments, String prefix) {
		String argument = runArguments.stream().filter((each) -> each.startsWith(prefix)).findFirst()
				.orElseThrow(() -> new AssertionError("No " + prefix));
		assertEquals("--env", runArguments.get(runArguments.indexOf(argument) - 1));
		return argument.substring(prefix.length());
	}

	@Test
	public void publishedAisArePinned() throws Exception {
		Configuration configuration = read(PUBLISHED);
		for (Configuration.Container ai : configuration.containers().subList(1, 3)) {
			assertEquals("ai", ai.choice());
			assertEquals("officeassistant-ai", ai.name());
			assertEquals("ghcr.io/officefloor/officeai-" + ai.id() + ":0.1.0", ai.image());
			assertTrue(ai.pull(), "People get the image the configuration names");
			assertTrue(ai.required(), "Nothing can be built without the AI chosen, so say when it can not start");

			// Anthropic allows no other product to offer signing in with a Claude
			// account without its approval, so people sign in with an API key
			assertFalse(ai.runArguments().stream().anyMatch((argument) -> argument.startsWith("OFFICEAI_SIGN_IN=")),
					ai.id() + " signs in as its image does for people");
		}
		assertEquals("Pay Anthropic for what you use.", configuration.containers().get(1).cost());
	}

	@Test
	public void localDiffersOnlyForTheLocalImages() throws Exception {
		Configuration published = read(PUBLISHED);
		Configuration local = read(LOCAL);
		assertEquals(published.version(), local.version());
		assertEquals(published.minimumBootstrap(), local.minimumBootstrap());
		assertEquals(published.user(), local.user());
		assertEquals(published.dev(), local.dev());
		assertEquals(published.network(), local.network());
		assertEquals(published.tools(), local.tools());
		assertEquals(published.display(), local.display());
		assertEquals(published.handover(), local.handover());
		assertEquals(published.terms(), local.terms());

		// The registry joins locally, and this computer's own Maven repository is used
		assertEquals(List.of("{home}/.officefloor/ai/claude/home", "{home}/.officefloor/ai/gemini/home",
				"{home}/.officefloor/ai/openai/home"), local.folders());
		assertEquals(published.containers().size() + 1, local.containers().size());
		assertEquals(published.aiDisplay(), local.aiDisplay());
		assertEquals("officeassistant-ai", local.aiDisplay().container());
		assertTrue(local.aiDisplay().attach("linux", "x64").contains("tcp://127.0.0.1:14501"));
		assertTrue(local.aiDisplay().attach("linux", "x64").contains("--env=GDK_BACKEND=x11"));
		assertTrue(local.aiDisplay().readyCommand().contains("exec"));

		Configuration.Container publishedContainer = published.containers().get(0);
		Configuration.Container localContainer = local.containers().get(0);
		assertEquals("ghcr.io/officefloor/officeassistant:local", localContainer.image());
		assertFalse(localContainer.pull(), "The local image is never pulled");
		assertTrue(localContainer.runArguments()
				.contains("{home}/.m2/repository:/home/assistant/.m2/repository"), "Locally built components are used");
		assertFalse(String.join(" ", localContainer.runArguments()).contains(".officefloor/m2"),
				"This computer's own Maven repository, never the one people get");
		assertEquals(publishedContainer.name(), localContainer.name());
		assertEquals(publishedContainer.ready(), localContainer.ready());
		assertTrue(localContainer.runArguments().contains("pnpm_config_registry=http://officeassistant-registry:4873/"),
				"Packages built on this computer, from the local registry by its name");
		assertTrue(localContainer.runArguments().contains("pnpm_config_minimum_release_age_exclude=[\"@officefloor/*\"]"),
				"Packages just built on this computer are let through");
		assertFalse(String.join(" ", publishedContainer.runArguments()).contains("pnpm_config_"),
				"People get packages from npm");

		// The AIs built on this computer, as published but for the image, and
		// Claude's sign in. Optional, as either may not be built here
		for (int i = 1; i <= 2; i++) {
			List<String> arguments = new ArrayList<>(local.containers().get(i).runArguments());
			int signIn = arguments.indexOf("OFFICEAI_SIGN_IN=account");
			if (signIn >= 0) {
				arguments.subList(signIn - 1, signIn + 1).clear();
			}
			assertEquals(published.containers().get(i).runArguments(), arguments);
		}
		Configuration.Container claude = local.containers().get(1);
		assertEquals("claude", claude.id());
		assertEquals("ai", claude.choice());
		assertEquals("Claude", claude.title());
		assertFalse(claude.free(), "Needs a paid plan or credit first");
		assertEquals("From Anthropic. Requires a paid subscription.", claude.description() + " " + claude.cost(),
				"Short, so the choice is easy to see");
		assertEquals("officeassistant-ai", claude.name());
		assertEquals("ghcr.io/officefloor/officeai-claude:local", claude.image());
		assertFalse(claude.pull());
		assertFalse(claude.required());
		assertTrue(claude.runArguments().contains("127.0.0.1:14501:14500"));
		assertTrue(claude.runArguments().contains("OFFICEAI_SIGN_IN=account"), "Development signs in with the Claude account");
		assertTrue(claude.runArguments().contains("{home}/.officefloor/ai/claude/home:/home/assistant"));
		assertTrue(claude.runArguments().contains("{dev}:/work"));
		assertTrue(claude.runArguments().contains("OFFICEBUILD_MCP_URL=http://officeassistant:7879/mcp"));
		assertTrue(claude.runArguments().contains("OFFICEASSISTANT_MCP_URL=http://officeassistant:7880/mcp"),
				"Office Assistant's own MCP server, with the web window");

		Configuration.Container gemini = local.containers().get(2);
		assertEquals("gemini", gemini.id());
		assertEquals("ai", gemini.choice());
		assertEquals("Gemini", gemini.title());
		assertTrue(gemini.free(), "Listed first, as it can be tried without paying");
		assertEquals("From Google. Free introductory use in many countries.", gemini.description() + " " + gemini.cost(),
				"Short, so the choice is easy to see");
		assertEquals("officeassistant-ai", gemini.name());
		assertEquals("ghcr.io/officefloor/officeai-gemini:local", gemini.image());
		assertFalse(gemini.pull());
		assertFalse(gemini.required());
		assertTrue(gemini.runArguments().contains("127.0.0.1:14501:14500"));
		assertTrue(gemini.runArguments().contains("OFFICEASSISTANT_AI_NAME=Gemini"));
		assertTrue(gemini.runArguments().contains("{home}/.officefloor/ai/gemini/home:/home/assistant"));
		assertTrue(gemini.runArguments().contains("{dev}:/work"));
		assertTrue(gemini.runArguments().contains("OFFICEBUILD_MCP_URL=http://officeassistant:7879/mcp"));
		assertTrue(gemini.runArguments().contains("OFFICEASSISTANT_MCP_URL=http://officeassistant:7880/mcp"),
				"Office Assistant's own MCP server, with the web window");
		assertFalse(gemini.runArguments().stream().anyMatch((argument) -> argument.startsWith("OFFICEAI_SIGN_IN=")));

		Configuration.Container openai = local.containers().get(3);
		assertEquals("openai", openai.id());
		assertEquals("ai", openai.choice());
		assertEquals("ChatGPT", openai.title());
		assertFalse(openai.free(), "Needs a paid plan before starting");
		assertEquals("From OpenAI. Uses your ChatGPT Plus or Pro plan.", openai.description() + " " + openai.cost(),
				"Short, so the choice is easy to see");
		assertEquals("officeassistant-ai", openai.name());
		assertEquals("ghcr.io/officefloor/officeai-openai:local", openai.image());
		assertFalse(openai.pull());
		assertFalse(openai.required());
		assertTrue(openai.runArguments().contains("127.0.0.1:14501:14500"));
		assertTrue(openai.runArguments().contains("OFFICEASSISTANT_AI_NAME=ChatGPT"));
		assertTrue(openai.runArguments().contains("{home}/.officefloor/ai/openai/home:/home/assistant"));
		assertTrue(openai.runArguments().contains("{dev}:/work"));
		assertTrue(openai.runArguments().contains("OFFICEBUILD_MCP_URL=http://officeassistant:7879/mcp"));
		assertTrue(openai.runArguments().contains("OFFICEASSISTANT_MCP_URL=http://officeassistant:7880/mcp"),
				"Office Assistant's own MCP server, with the web window");
		assertFalse(openai.runArguments().stream().anyMatch((argument) -> argument.startsWith("OFFICEAI_SIGN_IN=")));

		// The registry of packages built on this computer, such as OfficeCloud's
		// Vite plugin, until they are published. Its install-local.sh starts the
		// same container when publishing to it.
		Configuration.Container registry = local.containers().get(4);
		assertEquals("registry", registry.id());
		assertEquals("officeassistant-registry", registry.name());
		assertTrue(registry.image().startsWith("verdaccio/verdaccio:"), registry.image());
		assertTrue(registry.choice().isBlank(), "Always started locally");
		assertTrue(registry.runArguments().contains("127.0.0.1:4873:4873"), "Published on this computer only");
		assertTrue(registry.runArguments().contains("officeassistant-registry:/verdaccio/storage"),
				"Its packages are kept when started again");
		assertEquals("http://127.0.0.1:4873/-/ping", registry.ready());
		assertTrue(published.containers().stream().noneMatch((container) -> "registry".equals(container.id())),
				"People get packages from npm");
	}

	@Test
	public void endToEndConfigurationIsValid() throws Exception {
		Configuration configuration = read(Path.of("e2e/build/configuration.template.json"));

		assertEquals("officeassistant-e2e", configuration.containers().get(0).name());
		assertEquals("officeassistant-ai-e2e", configuration.containers().get(1).name());
		assertEquals("mock", configuration.containers().get(1).id());
		assertEquals("ai", configuration.containers().get(1).choice());
		assertTrue(configuration.containers().get(1).runArguments()
				.contains("OFFICEASSISTANT_MCP_URL=http://officeassistant-e2e:7880/mcp"), "The mock reaches the web window");
		assertNull(configuration.display());
		assertNull(configuration.aiDisplay());
	}

	private static String tool(String install, String start) {
		return """
				{ "id": "t", "name": "T", "programs": ["t"], "detect": ["-v"],
				  "install": %s,
				  "start": %s }
				""".formatted(install, start);
	}

	private static String minimal(String tool) {
		return """
				{ "version": 2, "minimumBootstrap": "0.2.0",
				  "user": "{home}/u", "dev": "{home}/d",
				  "tools": [ { "id": "g", "title": "g", "options": [ %s ] } ],
				  "containers": [ { "id": "c", "title": "C", "name": "c", "image": "i", "pull": false,
				    "runArguments": ["x"], "ready": "http://r", "timeoutSeconds": 1 } ],
				  "handover": { "open": "http://o" } }
				""".formatted(tool);
	}

	private static Configuration withDisplay(String attach) {
		return Configuration.read(minimal(tool("{ \"linux\": [ { \"tell\": \"hello\" } ] }", "{}"))
				.replace("\"handover\"", "\"display\": { \"attach\": " + attach + " }, \"handover\""));
	}

	@Test
	public void attachForEverySystem() {
		Configuration.Display display = withDisplay("[\"{xpra}\", \"attach\"]").display();
		assertEquals(List.of("{xpra}", "attach"), display.attach("linux", "x64"));
		assertEquals(List.of("{xpra}", "attach"), display.attach("windows", "arm64"));
	}

	@Test
	public void attachForEachSystem() {
		Configuration.Display display = withDisplay(
				"{ \"linux\": [\"linux\"], \"mac-arm64\": [\"mac-arm64\"], \"mac\": [\"mac\"] }").display();
		assertEquals(List.of("linux"), display.attach("linux", "arm64"));
		assertEquals(List.of("mac-arm64"), display.attach("mac", "arm64"), "The architecture's own first");
		assertEquals(List.of("mac"), display.attach("mac", "x64"));
		assertNull(display.attach("windows", "x64"), "None, so Office Assistant opens in the browser");
	}

	@Test
	public void attachForUnknownSystemRefused() {
		assertThrows(ConfigurationException.class, () -> withDisplay("{ \"beos\": [\"x\"] }"));
		assertThrows(ConfigurationException.class, () -> withDisplay("{}"));
		assertThrows(ConfigurationException.class, () -> withDisplay("{ \"linux\": [] }"));
	}

	@Test
	public void minimalIsValid() {
		Configuration configuration = Configuration.read(
				minimal(tool("{ \"linux\": [ { \"tell\": \"hello\" } ] }", "{}")));
		Configuration.Component component = configuration.tools().get(0).options().get(0);
		assertEquals("tell", component.installSteps("linux", "x64").get(0).type());
		assertEquals(null, component.installSteps("windows", "x64"));
		assertEquals(null, configuration.display());
	}

	@Test
	public void architectureSpecificSteps() {
		Configuration configuration = Configuration.read(
				minimal(tool("{ \"mac-arm64\": [ { \"tell\": \"arm\" } ], \"mac\": [ { \"tell\": \"any\" } ] }", "{}")));
		Configuration.Component component = configuration.tools().get(0).options().get(0);
		assertEquals(1, component.installSteps("mac", "arm64").size());
		assertEquals("tell", component.installSteps("mac", "arm64").get(0).type());
		assertEquals(1, component.installSteps("mac", "x64").size());
	}

	@Test
	public void refusesMistakes() {
		Map<String, String> mistakes = Map.of(
				"{ \"script\": \"rm -rf /\" }", "must be exactly one of",
				"{ \"tell\": \"a\", \"run\": [\"b\"] }", "must be exactly one of",
				"{ \"run\": \"not a list\" }", "must be a list of text",
				"{ \"wait\": { } }", "must have a command or a url",
				"{ \"mergeJson\": { \"file\": \"f\", \"path\": [\"p\"] } }", "needs 'value'");
		for (Map.Entry<String, String> mistake : mistakes.entrySet()) {
			ConfigurationException failure = assertThrows(ConfigurationException.class,
					() -> Configuration.read(minimal(tool("{ \"linux\": [ " + mistake.getKey() + " ] }", "{}"))),
					mistake.getKey());
			assertTrue(failure.getMessage().contains(mistake.getValue()),
					"Should say '" + mistake.getValue() + "': " + failure.getMessage());
		}
		assertThrows(ConfigurationException.class,
				() -> Configuration.read(minimal(tool("{ \"linux\": [ { \"tell\": \"x\" } ] }", "{}"))
						.replace("\"version\": 2", "\"version\": 3")));
		assertThrows(ConfigurationException.class,
				() -> Configuration.read(minimal(tool("{ \"unknown\": [ { \"tell\": \"x\" } ] }", "{}"))));
		assertThrows(ConfigurationException.class, () -> Configuration.read("not json"));
	}

	@Test
	public void refusesNoContainers() {
		String json = minimal(tool("{}", "{}"));
		int start = json.indexOf("\"containers\":");
		int handover = json.indexOf("\"handover\":");
		String noContainers = json.substring(0, start) + "\"containers\": [], " + json.substring(handover);
		ConfigurationException failure = assertThrows(ConfigurationException.class,
				() -> Configuration.read(noContainers));
		assertTrue(failure.getMessage().contains("starts no containers"), failure.getMessage());
	}

	@Test
	public void versions() {
		assertEquals(0, Configuration.compareVersions("0.2.0", "0.2.0"));
		assertEquals(0, Configuration.compareVersions("0.2.0-SNAPSHOT", "0.2"));
		assertTrue(Configuration.compareVersions("0.3.0", "0.10.0") < 0);
		assertTrue(Configuration.compareVersions("1.0.0", "0.9.9") > 0);
		assertTrue(Configuration.compareVersions("unknown", "9.9.9") > 0, "A build without a version follows all");
		assertTrue(Configuration.read(minimal(tool("{}", "{}"))).isFollowableBy("0.2.0"));
		assertFalse(Configuration.read(minimal(tool("{}", "{}")).replace("0.2.0", "0.9.0"))
				.isFollowableBy("0.2.0"));
	}

	/**
	 * The Mac's xpra can take longer to speak than xpra's server waits by itself.
	 */
	@Test
	public void waitsForTheMacsXpra() throws Exception {
		for (Path file : List.of(PUBLISHED, LOCAL)) {
			for (Configuration.Container container : read(file).containers()) {
				if (!container.name().equals("officeassistant-registry")) {
					assertTrue(container.runArguments().contains("XPRA_SOCKET_TIMEOUT=300"),
							container.id() + " in " + file);
				}
			}
		}
	}

}
