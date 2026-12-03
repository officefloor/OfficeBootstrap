# End to end test

Runs the whole solution with the deterministic mock AI.

```bash
mvn -Pnative package
./e2e/run.sh
```

The script:

1. Builds the local OfficeAssistant and mock AI images, unless published images are named.
2. Starts both through the native OfficeBootstrap program.
3. Sends prompts through OfficeAssistant.
4. Confirms the mock's replies, a written application file, an OfficeBuild MCP call and a question.
5. Clears everything it created.

It uses its own network, container names, folders and ports, so it does not touch a running OfficeAssistant.

To use published images:

```bash
OFFICEASSISTANT_IMAGE=ghcr.io/officefloor/officeassistant:edge \
OFFICEAI_MOCK_IMAGE=ghcr.io/officefloor/officeai-mock:edge \
./e2e/run.sh
```

The mock lives in `~/OfficeAI_Mock` by default. Set `OFFICEAI_MOCK_REPO` to another folder.

## Operating systems

OfficeBootstrap is the part that runs on each operating system, so this test lives
here. OfficeAssistant and the mock run as Linux containers in every environment.
The Linux pipeline runs this test. The native build and tests on Windows and Mac
cover the operating system specific parts of OfficeBootstrap.
