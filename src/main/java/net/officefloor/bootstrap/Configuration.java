package net.officefloor.bootstrap;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * <p>
 * What to install and start, read from the downloaded configuration.
 * <p>
 * The program only follows it, so what is installed changes without a new
 * version of the program. Every part is checked when read, so a mistake is
 * found before anything runs.
 *
 * @param version          Version of the configuration's format.
 * @param minimumBootstrap Oldest version of this program able to follow it.
 * @param user             Folder holding settings, sign ins and the browser
 *                         profile.
 * @param dev              Folder holding the applications, one folder each.
 * @param folders          Further folders to create, such as the AI's home.
 * @param network          Docker network joining the containers, or empty for
 *                         none.
 * @param tools            Groups of tools, such as the container engine and
 *                         xpra.
 * @param containers       Containers to start, in order.
 * @param display          How OfficeAssistant's browser is shown, or
 *                         <code>null</code>.
 * @param aiDisplay        How the AI's browser is shown, or <code>null</code>.
 * @param handover         Handing over to OfficeAssistant.
 * @param terms            Terms the person agrees to before anything is
 *                         installed, or <code>null</code> for none.
 */
public record Configuration(int version, String minimumBootstrap, String user, String dev, List<String> folders,
		String network, List<ToolGroup> tools, List<Container> containers, Display display, Display aiDisplay,
		Handover handover, Terms terms) {

	/**
	 * Version of the configuration's format this program reads.
	 */
	public static final int FORMAT_VERSION = 2;

	/**
	 * Systems a component can be installed or started on. The base system, such
	 * as <code>mac</code>, applies to every architecture of it.
	 */
	public static final Set<String> SYSTEMS = Set.of("linux", "mac", "windows", "linux-x64", "linux-arm64", "mac-x64",
			"mac-arm64", "windows-x64", "windows-arm64");

	/**
	 * Failure in the configuration.
	 */
	public static class ConfigurationException extends RuntimeException {

		private static final long serialVersionUID = 1L;

		/**
		 * Instantiate.
		 *
		 * @param message Message.
		 */
		public ConfigurationException(String message) {
			super(message);
		}
	}

	/**
	 * Something that can be installed: Docker, or xpra.
	 *
	 * @param id           Identifier.
	 * @param name         Name shown to the person.
	 * @param description  Plain words on what it is.
	 * @param cost         Plain words on what it costs.
	 * @param free         Whether it can be used without paying.
	 * @param programs     Programs to try, in order, such as <code>docker</code>
	 *                     then <code>/Applications/Docker.app/Contents/Resources/bin/docker</code>.
	 *                     The first that answers is <code>{program}</code>.
	 * @param installed    Arguments checking only that the program is installed,
	 *                     so it can be started when it is not running. Empty
	 *                     when the program is always ready once installed.
	 * @param detect       Arguments given to the program to check it answers and
	 *                     is running, such as <code>version</code>.
	 * @param allowedHosts Hosts downloads may come from.
	 * @param install      Steps to install, for each system.
	 * @param start        Steps to start it when installed but not running, for
	 *                     each system.
	 * @param knownCauses  Known causes of failure, given to the AI.
	 * @param provides     Values it provides once chosen, such as
	 *                     <code>engine</code>.
	 */
	public record Component(String id, String name, String description, String cost, boolean free,
			List<String> programs, List<String> installed, List<String> detect, List<String> allowedHosts,
			Map<String, List<Step>> install, Map<String, List<Step>> start, List<String> knownCauses,
			Map<String, Object> provides) {

		/**
		 * Obtains the steps to install it on the system.
		 *
		 * @param system System, such as <code>linux</code>.
		 * @param arch   Architecture, such as <code>x64</code>.
		 * @return Steps, or <code>null</code> if it can not be installed there.
		 */
		public List<Step> installSteps(String system, String arch) {
			return stepsFor(this.install, system, arch);
		}

		/**
		 * Obtains the steps to start it on the system.
		 *
		 * @param system System, such as <code>linux</code>.
		 * @param arch   Architecture, such as <code>x64</code>.
		 * @return Steps, or <code>null</code> if it is not started separately.
		 */
		public List<Step> startSteps(String system, String arch) {
			return stepsFor(this.start, system, arch);
		}

		private static List<Step> stepsFor(Map<String, List<Step>> steps, String system, String arch) {
			List<Step> specific = steps.get(system + "-" + arch);
			return (specific != null) ? specific : steps.get(system);
		}
	}

	/**
	 * A group of tools where one is needed, such as a container engine.
	 *
	 * @param id       Identifier.
	 * @param title    Title shown to the person.
	 * @param optional Whether the person may go without.
	 * @param options  Tools, the first that is installed being used, otherwise
	 *                 the first installed for the person.
	 */
	public record ToolGroup(String id, String title, boolean optional, List<Component> options) {
	}

	/**
	 * A container to start.
	 *
	 * @param id             Identifier.
	 * @param title          Name shown to the person, such as
	 *                       <code>OfficeAssistant</code>.
	 * @param name           Name of the container.
	 * @param image          Image to run.
	 * @param pull           Whether to pull the newest image first.
	 * @param required       Whether OfficeAssistant needs it. A container that is
	 *                       not required is skipped when its image is not
	 *                       available yet.
	 * @param enabled        Whether to start it at all.
	 * @param runArguments   Arguments to run it with, before the image.
	 * @param ready          Address answering once it is ready, or empty.
	 * @param timeoutSeconds Longest to wait until ready.
	 * @param choice         Group the person chooses one from, such as
	 *                       <code>ai</code>, or empty to always start it.
	 * @param description    Plain words on it, shown when the person chooses.
	 * @param free           Whether it can be tried without paying, so it is
	 *                       listed first when the person chooses.
	 * @param cost           Plain words on what it costs, shown when the person
	 *                       chooses.
	 * @param chat           Address of the AI's own chat, where the person may ask
	 *                       for help should the setup fail, or empty.
	 */
	public record Container(String id, String title, String name, String image, boolean pull, boolean required,
			boolean enabled, List<String> runArguments, String ready, int timeoutSeconds, String choice,
			String description, boolean free, String cost, String chat) {
	}

	/**
	 * How a browser is shown on the person's screen.
	 *
	 * @param attachBySystem Command attaching the xpra client, by system, such as
	 *                       <code>linux</code> or <code>linux-x64</code>, with
	 *                       {@link #ALL_SYSTEMS} for every system.
	 * @param ready          Address answering once the xpra server is ready, or
	 *                       empty.
	 * @param readyCommand   Command succeeding once the xpra server answers, or
	 *                       empty to only check the address. A port published by
	 *                       Docker answers before the xpra server does, so this
	 *                       checks the server itself.
	 * @param timeoutSeconds Longest to wait until ready.
	 * @param container      Container whose display this is, or empty to always
	 *                       show it. The display is skipped when its container
	 *                       is not available.
	 */
	public record Display(Map<String, List<String>> attachBySystem, String ready, List<String> readyCommand,
			int timeoutSeconds, String container) {

		/**
		 * Obtains the command attaching the xpra client on the system: the one for
		 * the system and architecture, else the system, else every system.
		 *
		 * @param system System, such as <code>linux</code>.
		 * @param arch   Architecture, such as <code>x64</code>.
		 * @return Command, or <code>null</code> if none is given for the system.
		 */
		public List<String> attach(String system, String arch) {
			List<String> specific = this.attachBySystem.get(system + "-" + arch);
			if (specific != null) {
				return specific;
			}
			List<String> forSystem = this.attachBySystem.get(system);
			return (forSystem != null) ? forSystem : this.attachBySystem.get(ALL_SYSTEMS);
		}
	}

	/**
	 * Key of a command for every system.
	 */
	public static final String ALL_SYSTEMS = "";

	/**
	 * Handing over to OfficeAssistant.
	 *
	 * @param open Address opened in the person's browser, or used when the
	 *             browser can not be shown with xpra.
	 */
	public record Handover(String open) {
	}

	/**
	 * Terms the person agrees to once, before anything is installed. They are
	 * asked again only when the terms change.
	 *
	 * @param text Terms, in plain words.
	 * @param link Address of the full terms, such as the licence.
	 */
	public record Terms(String text, String link) {
	}

	/**
	 * Step types this program knows.
	 */
	public static final Set<String> STEP_TYPES = Set.of(Step.TELL, Step.DOWNLOAD, Step.RUN, Step.WAIT, Step.MERGE_JSON);

	/**
	 * A step of installing, starting or registering.
	 *
	 * @param type   Type, one of {@link #STEP_TYPES}.
	 * @param values Values of the step.
	 */
	public record Step(String type, Map<String, Object> values) {

		/**
		 * Tells the person something.
		 */
		public static final String TELL = "tell";

		/**
		 * Downloads a file from an allowed host, available as
		 * <code>{download}</code>.
		 */
		public static final String DOWNLOAD = "download";

		/**
		 * Runs a command.
		 */
		public static final String RUN = "run";

		/**
		 * Exit status of a command run saying the computer must restart, then the
		 * steps are run again.
		 */
		public static final String RESTART = "restart";

		/**
		 * Plain words on what is wrong, by exit status of a command run.
		 */
		public static final String PROBLEMS = "problems";

		/**
		 * What the person changes in their computer's own settings, by exit status
		 * of a command run.
		 */
		public static final String GUIDES = "guides";

		/**
		 * Waits until a command succeeds or an address answers.
		 */
		public static final String WAIT = "wait";

		/**
		 * Merges an entry into a JSON settings file.
		 */
		public static final String MERGE_JSON = "mergeJson";
	}

	/**
	 * Reads the configuration.
	 *
	 * @param json JSON of the configuration.
	 * @return {@link Configuration}.
	 * @throws ConfigurationException If not valid.
	 */
	public static Configuration read(String json) throws ConfigurationException {
		Object root;
		try {
			root = Json.read(json);
		} catch (Json.JsonException ex) {
			throw new ConfigurationException("Configuration is not valid JSON: " + ex.getMessage());
		}
		Node node = new Node("configuration", root);
		int version = node.integer("version");
		if (version != FORMAT_VERSION) {
			throw new ConfigurationException(
					"Configuration is version " + version + ", but this program reads version " + FORMAT_VERSION);
		}
		List<ToolGroup> tools = new ArrayList<>();
		for (Node group : node.objects("tools")) {
			List<Component> options = new ArrayList<>();
			for (Node option : group.objects("options")) {
				options.add(component(option));
			}
			tools.add(new ToolGroup(group.string("id"), group.string("title"), group.optionalBoolean("optional"),
					options));
		}
		List<Container> containers = new ArrayList<>();
		for (Node container : node.objects("containers")) {
			String chat = container.optionalString("chat");
			if (!chat.isEmpty() && !chat.startsWith("https://")) {
				throw new ConfigurationException(container.path + ".chat must be an https address");
			}
			containers.add(new Container(container.string("id"), container.string("title"), container.string("name"),
					container.string("image"), container.bool("pull"), container.optionalBoolean("required", true),
					container.optionalBoolean("enabled", true), container.strings("runArguments"),
					container.optionalString("ready"), container.optionalInteger("timeoutSeconds", 120),
					container.optionalString("choice"), container.optionalString("description"),
					container.optionalBoolean("free"), container.optionalString("cost"), chat));
		}
		checkContainers(containers);
		if (containers.stream().noneMatch(Container::enabled)) {
			throw new ConfigurationException("Configuration starts no containers");
		}
		Node handover = node.object("handover");
		return new Configuration(version, node.string("minimumBootstrap"), node.string("user"), node.string("dev"),
				node.optionalStrings("folders"), node.optionalString("network"), tools, containers,
				display(node.optionalObject("display")), display(node.optionalObject("aiDisplay")),
				new Handover(handover.string("open")), terms(node.optionalObject("terms")));
	}

	/**
	 * Reads the terms, whose full terms must be over HTTPS.
	 *
	 * @param node Node of the terms, or <code>null</code> for none.
	 * @return {@link Terms}, or <code>null</code> for none.
	 */
	private static Terms terms(Node node) {
		if (node == null) {
			return null;
		}
		String link = node.string("link");
		if (!link.startsWith("https://")) {
			throw new ConfigurationException("The full terms must be at an https address, not " + link);
		}
		return new Terms(node.string("text"), link);
	}

	/**
	 * Checks the containers can be told apart.
	 *
	 * @param containers Containers.
	 */
	private static void checkContainers(List<Container> containers) {
		Set<String> ids = new HashSet<>();
		for (Container container : containers) {
			if (!ids.add(container.id())) {
				throw new ConfigurationException("Containers have the same id '" + container.id() + "'");
			}
		}
	}

	/**
	 * Reads how a browser is shown.
	 *
	 * @param node Node of the display, or <code>null</code>.
	 * @return {@link Display}, or <code>null</code> when there is none.
	 */
	private static Display display(Node node) {
		return (node == null) ? null
				: new Display(commandBySystem(node, "attach"), node.optionalString("ready"),
						node.optionalStrings("readyCommand"), node.optionalInteger("timeoutSeconds", 30),
						node.optionalString("container"));
	}

	/**
	 * Reads a command, either one for every system, or one for each system, such
	 * as the xpra client running through XWayland only on Linux.
	 */
	private static Map<String, List<String>> commandBySystem(Node node, String name) {
		if (node.isList(name)) {
			return Map.of(ALL_SYSTEMS, node.strings(name));
		}
		Node commands = node.object(name);
		Map<String, List<String>> bySystem = new LinkedHashMap<>();
		for (String system : commands.keys()) {
			if (!SYSTEMS.contains(system)) {
				throw new ConfigurationException(commands.path + " has unknown system '" + system + "'");
			}
			bySystem.put(system, commands.strings(system));
		}
		if (bySystem.isEmpty()) {
			throw new ConfigurationException(commands.path + " needs a command for a system");
		}
		return bySystem;
	}

	private static Component component(Node option) {
		return new Component(option.string("id"), option.string("name"), option.optionalString("description"),
				option.optionalString("cost"), option.optionalBoolean("free"), option.strings("programs"),
				option.optionalStrings("installed"), option.strings("detect"), option.optionalStrings("allowedHosts"),
				stepsBySystem(option, "install"), stepsBySystem(option, "start"), option.optionalStrings("knownCauses"),
				map(option.optionalObject("provides")));
	}

	private static Map<String, Object> map(Node node) {
		return (node == null) ? Map.of() : node.map();
	}

	private static Map<String, List<Step>> stepsBySystem(Node option, String name) {
		Node steps = option.optionalObject(name);
		Map<String, List<Step>> bySystem = new LinkedHashMap<>();
		if (steps != null) {
			for (String system : steps.keys()) {
				if (!SYSTEMS.contains(system)) {
					throw new ConfigurationException(steps.path + " has unknown system '" + system + "'");
				}
				bySystem.put(system, steps(steps.objects(system)));
			}
		}
		return bySystem;
	}

	private static List<Step> steps(List<Node> nodes) {
		List<Step> steps = new ArrayList<>();
		for (Node step : nodes) {
			List<String> types = step.keys().stream().filter(STEP_TYPES::contains).toList();
			if (types.size() != 1) {
				throw new ConfigurationException(step.path + " must be exactly one of " + STEP_TYPES + ", but has "
						+ step.keys());
			}
			String type = types.get(0);
			switch (type) {
			case Step.TELL, Step.DOWNLOAD -> step.string(type);
			case Step.RUN -> {
				step.strings(type);
				step.optionalInteger(Step.RESTART, 0);
				Node problems = step.optionalObject(Step.PROBLEMS);
				if (problems != null) {
					for (String status : problems.keys()) {
						if (!status.matches("\\d+")) {
							throw new ConfigurationException(problems.path + " must be by exit status, not " + status);
						}
						problems.string(status);
					}
				}
				Node guides = step.optionalObject(Step.GUIDES);
				if (guides != null) {
					for (String status : guides.keys()) {
						if (!status.matches("\\d+")) {
							throw new ConfigurationException(guides.path + " must be by exit status, not " + status);
						}
						checkGuide(guides.object(status));
					}
				}
			}
			case Step.WAIT -> {
				Node wait = step.object(type);
				if (!wait.keys().contains("command") && !wait.keys().contains("url")) {
					throw new ConfigurationException(wait.path + " must have a command or a url");
				}
			}
			case Step.MERGE_JSON -> {
				Node merge = step.object(type);
				merge.string("file");
				merge.strings("path");
				merge.required("value");
			}
			default -> throw new IllegalStateException(type);
			}
			steps.add(new Step(type, step.map()));
		}
		return steps;
	}

	/**
	 * Checks a {@link Guide}, so it is never found wrong in front of the person.
	 */
	private static void checkGuide(Node guide) {
		guide.string("title");
		guide.strings("text");
		guide.strings("computer");
		List<Node> pages = new ArrayList<>(guide.objects("makes"));
		pages.forEach((make) -> make.strings("startsWith"));
		pages.add(guide.object("otherwise"));
		for (Node page : pages) {
			page.string("name");
			page.strings("steps");
			page.string("key");
			if (!page.string("link").startsWith("https://")) {
				throw new ConfigurationException(page.path + ".link must be an https address");
			}
			Node setting = page.object("setting");
			setting.keys().forEach(setting::string);
		}
	}

	/**
	 * Determines whether this program is new enough for the configuration.
	 *
	 * @param programVersion Version of this program.
	 * @return <code>true</code> if new enough.
	 */
	public boolean isFollowableBy(String programVersion) {
		return compareVersions(programVersion, this.minimumBootstrap) >= 0;
	}

	/**
	 * Compares versions such as <code>0.2.0</code>, ignoring anything after a
	 * hyphen, so <code>0.2.0-SNAPSHOT</code> counts as <code>0.2.0</code>. A
	 * version that can not be read, such as one built without a version, counts
	 * as the newest.
	 *
	 * @param left  Version.
	 * @param right Version.
	 * @return Negative, zero or positive, as for {@link Comparable}.
	 */
	public static int compareVersions(String left, String right) {
		int[] a = parts(left);
		int[] b = parts(right);
		if (a == null) {
			return (b == null) ? 0 : 1;
		} else if (b == null) {
			return -1;
		}
		for (int i = 0; i < Math.max(a.length, b.length); i++) {
			int x = (i < a.length) ? a[i] : 0;
			int y = (i < b.length) ? b[i] : 0;
			if (x != y) {
				return Integer.compare(x, y);
			}
		}
		return 0;
	}

	private static int[] parts(String version) {
		String plain = version.split("-", 2)[0];
		if (!plain.matches("\\d+(\\.\\d+)*")) {
			return null;
		}
		String[] split = plain.split("\\.");
		int[] parts = new int[split.length];
		for (int i = 0; i < split.length; i++) {
			parts[i] = Integer.parseInt(split[i]);
		}
		return parts;
	}

	/**
	 * A part of the JSON, with its path for messages.
	 */
	private static class Node {

		private final String path;

		private final Map<String, Object> map;

		@SuppressWarnings("unchecked")
		private Node(String path, Object value) {
			if (!(value instanceof Map)) {
				throw new ConfigurationException(path + " must be an object");
			}
			this.path = path;
			this.map = (Map<String, Object>) value;
		}

		private Map<String, Object> map() {
			return Collections.unmodifiableMap(this.map);
		}

		private List<String> keys() {
			return List.copyOf(this.map.keySet());
		}

		private Object required(String name) {
			if (!this.map.containsKey(name) || (this.map.get(name) == null)) {
				throw new ConfigurationException(this.path + " needs '" + name + "'");
			}
			return this.map.get(name);
		}

		private String string(String name) {
			Object value = this.required(name);
			if (!(value instanceof String text) || text.isBlank()) {
				throw new ConfigurationException(this.path + "." + name + " must be text");
			}
			return (String) value;
		}

		private String optionalString(String name) {
			return this.map.containsKey(name) ? this.string(name) : "";
		}

		private int integer(String name) {
			Object value = this.required(name);
			if (!(value instanceof Long number)) {
				throw new ConfigurationException(this.path + "." + name + " must be a whole number");
			}
			return number.intValue();
		}

		private int optionalInteger(String name, int defaultValue) {
			return this.map.containsKey(name) ? this.integer(name) : defaultValue;
		}

		private boolean bool(String name) {
			Object value = this.required(name);
			if (!(value instanceof Boolean flag)) {
				throw new ConfigurationException(this.path + "." + name + " must be true or false");
			}
			return flag;
		}

		private boolean optionalBoolean(String name) {
			return this.optionalBoolean(name, false);
		}

		private boolean optionalBoolean(String name, boolean defaultValue) {
			return this.map.containsKey(name) ? this.bool(name) : defaultValue;
		}

		private List<String> strings(String name) {
			Object value = this.required(name);
			if (!(value instanceof List<?> list) || list.isEmpty()
					|| !list.stream().allMatch((item) -> item instanceof String)) {
				throw new ConfigurationException(this.path + "." + name + " must be a list of text");
			}
			return list.stream().map(String.class::cast).toList();
		}

		private boolean isList(String name) {
			return this.required(name) instanceof List<?>;
		}

		private List<String> optionalStrings(String name) {
			return this.map.containsKey(name) ? this.strings(name) : List.of();
		}

		private Node object(String name) {
			return new Node(this.path + "." + name, this.required(name));
		}

		private Node optionalObject(String name) {
			return this.map.containsKey(name) ? this.object(name) : null;
		}

		private List<Node> objects(String name) {
			Object value = this.required(name);
			if (!(value instanceof List<?> list)) {
				throw new ConfigurationException(this.path + "." + name + " must be a list");
			}
			List<Node> nodes = new ArrayList<>();
			for (int i = 0; i < list.size(); i++) {
				nodes.add(new Node(this.path + "." + name + "[" + i + "]", list.get(i)));
			}
			return nodes;
		}
	}

}
