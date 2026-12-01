# OfficeBootstrap

The program you download to start [OfficeAssistant](https://github.com/officefloor/OfficeAssistant), your small business's own IT team for its online presence.

Download it for your computer, and run it. That is all.
It checks your computer can run containers, starts OfficeAssistant and opens it in your browser.

You will see it called OfficeAssistant. OfficeBootstrap is only the name of this repository.

Not ready yet: this first version only checks for a container engine. Linux comes first, then Windows, then Mac.

## Already know containers?

You do not need this program. Run OfficeAssistant's image directly, as its README describes.

## Downloads

From the [latest release](https://github.com/officefloor/OfficeBootstrap/releases/latest):

| Computer | File |
| --- | --- |
| Linux | `OfficeAssistant-linux-x64.tar.gz` |
| Windows | `OfficeAssistant-windows-x64.exe` |
| Mac, Apple silicon or Intel | `OfficeAssistant-macos.zip` |

The Mac and Windows programs are not signed yet, so your computer will warn about them.

## Building

Needs GraalVM Community Edition 25. With SDKMAN:

```bash
sdk env install
mvn -Pnative package
./target/officebootstrap
```

`mvn package` without `-Pnative` builds and tests on the JVM only, which is quicker.

## Releasing

Push a tag, such as `v0.1.0`. GitHub Actions builds the program on Linux, Windows and Mac, and publishes them as a release.
How it works is in [docs/design.md](docs/design.md).

## Licence

Apache 2.0. See [LICENSE.txt](LICENSE.txt).
