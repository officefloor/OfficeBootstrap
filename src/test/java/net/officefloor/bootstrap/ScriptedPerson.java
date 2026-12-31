package net.officefloor.bootstrap;

import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;

/**
 * Stands in for the person, answering as scripted and recording what they are
 * told and asked.
 */
public class ScriptedPerson implements Person {

	/**
	 * Answers to approvals, in order. No more answers means no.
	 */
	final Deque<Boolean> approvals = new ArrayDeque<>();

	/**
	 * Answers to choices, in order. No more answers means none chosen.
	 */
	final Deque<Integer> choices = new ArrayDeque<>();

	/**
	 * Whether the person agrees to the terms.
	 */
	boolean agreesToTerms = true;

	/**
	 * Everything told, asked and offered, in order.
	 */
	final List<String> heard = new ArrayList<>();

	/**
	 * Progress reported, in order.
	 */
	final List<String> progressReports = new ArrayList<>();

	/**
	 * Progress of a step reported, in order.
	 */
	final List<String> stepReports = new ArrayList<>();

	/**
	 * Requests to set up again, in order. Each is taken by the program.
	 */
	int setUpAgainRequests = 0;

	/**
	 * Requests to set up again, made as soon as the person is told it is ready.
	 */
	int setUpAgainWhenReady = 0;

	/**
	 * Whether OfficeAssistant was opened.
	 */
	boolean opened = false;

	/**
	 * Whether the person may ask to set up again.
	 */
	boolean canSetUpAgain = false;

	/**
	 * Whether the person is in their browser.
	 */
	boolean inBrowser = false;

	/**
	 * How long the setup page has been shown.
	 */
	Duration pageShownFor = Duration.ZERO;

	/**
	 * Address given once ready, or <code>null</code>.
	 */
	String ready = null;

	/**
	 * Heading last given.
	 */
	String heading = null;

	/**
	 * Obtains all that was heard.
	 *
	 * @return All heard, a line each.
	 */
	String heard() {
		return String.join("\n", this.heard);
	}

	/*
	 * ================= Person ===================
	 */

	@Override
	public void tell(String text) {
		this.heard.add(text);
	}

	@Override
	public boolean approve(String question) {
		this.heard.add("ASKED: " + question);
		return !this.approvals.isEmpty() && this.approvals.removeFirst();
	}

	@Override
	public boolean agree(String terms, String link) {
		this.heard.add("TERMS: " + terms + " " + link);
		return this.agreesToTerms;
	}

	@Override
	public void heading(String heading) {
		this.heading = heading;
		this.heard.add("HEADING: " + heading);
	}

	@Override
	public void progress(String activity, int done, int total) {
		this.progressReports.add(done + "/" + total + " " + activity);
	}

	@Override
	public void lookElsewhere(String text) {
		this.stepReports.add("ELSEWHERE: " + text);
	}

	@Override
	public void stepProgress(String detail, long done, long total) {
		this.stepReports.add(done + "/" + total + " " + detail);
	}

	@Override
	public void ready(String url) {
		this.ready = url;
		if (this.setUpAgainWhenReady > 0) {
			this.setUpAgainWhenReady--;
			this.setUpAgainRequests++;
		}
	}

	@Override
	public void open() {
		this.opened = true;
	}

	@Override
	public void finish() {
		this.canSetUpAgain = false;
	}

	@Override
	public boolean isInBrowser() {
		return this.inBrowser;
	}

	@Override
	public Duration shownFor() {
		return this.pageShownFor;
	}

	@Override
	public void offerSetUpAgain(boolean offered) {
		this.canSetUpAgain = offered;
	}

	@Override
	public boolean takeSetUpAgainRequest() {
		if (this.setUpAgainRequests > 0) {
			this.setUpAgainRequests--;
			return true;
		}
		return false;
	}

	@Override
	public int choose(String title, List<Option> options) {
		this.heard.add("CHOOSE: " + title);
		String heading = "";
		for (Option option : options) {
			if (!option.heading().equals(heading)) {
				heading = option.heading();
				this.heard.add("UNDER: " + heading);
			}
			this.heard.add((option.installed() ? "INSTALLED: " : "OPTION: ") + option.name() + ". " + option.description()
					+ (option.selected() ? " SELECTED" : ""));
		}
		return this.choices.isEmpty() ? -1 : this.choices.removeFirst();
	}

}
