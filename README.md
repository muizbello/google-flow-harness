# Flow Scene Queue

A Chrome extension for importing Markdown image prompts into a saved queue beside Google Flow. Independent project; not affiliated with Google.

**Status: version 0.2, experimental.** Prompt submission has been manually verified. Model/settings selection and project naming remain manual. Project selection and native download requests are implemented and await live verification.

## Requirements

- Chrome 116 or newer and access to Google Flow.
- An existing Google sign-in in the browser. The extension does not require an API key.
- Node.js 26 for development checks only. Loading the extension requires no build step or package installation.

## Load in Chrome

1. Clone this repository or download and extract its source, then open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select this project's `extension` directory.
3. Refresh your Flow tab, then click the extension's toolbar icon to open the side panel.
4. Import `examples/scenes.md` or your own Markdown. Expand scene entries to inspect the exact prompts.
5. From Flow's home page, click **Create project** in the panel, or open an existing project. Creation uses the visible New project control and binds the new project address to the queue. Complete a creation dialog manually if Flow presents one. Project naming is manual.
6. Select image mode, your model, and **x1** output in Flow. Enable **Show tile details** and **Clear prompt on submit** in Flow's project settings. Leave the image tiles visible.
7. Check the settings confirmation and click **Run / Resume queue**. This submits every remaining scene as its preceding image is confirmed, and spends Flow credits. For the first live check, use a short two-scene file and watch the result.
8. Keep the side panel and Flow tab open. Avoid manually generating, changing filters, scrolling through older results, or changing projects during a run. **Pause queue** prevents the next submission; it does not cancel work already submitted.

Progress stays in local extension storage across panel closure or browser restart. The run loop lives in the panel, not Chrome's short-lived service worker. Closing the panel stops further sequencing, although an in-flight click may still reach Flow. Reopening does not automatically start a run.

Each submission receives a saved attempt ID before the Generate click. Resume inspects an existing attempt instead of sending it again. Reloading Flow loses its in-memory tracking record: the runner stops and asks for manual confirmation rather than recreating the request. If the first project-creation reply is lost, another Create project action checks the previously recorded tab instead of clicking New project again.

The original **Send next scene** mode remains available. **Image finished — mark complete** and **No generation occurred — allow retry** are manual recovery controls. Inspect Flow before using them; a retry can spend credits twice. Clear leftover prompt text yourself before retrying. Existing prompt drafts are not overwritten.

## Browse existing projects

Open Flow home, then click **Load projects from Flow home** in the side panel. Select a project and click **Open selected project** to open it in a new tab. The list includes only project cards currently loaded on Flow home; scroll there to load more and click the load button again. Opening a project does not replace the saved queue or change its project binding. These controls are unavailable during an active queue run.

Click **Download selected project** to open the selection in a new tab and invoke Flow's **More options → Download project** action. The extension waits for the project controls, then sends one download request. Keep the side panel open until the request is sent, and keep the Flow tab open while the file is prepared. Chrome controls the save location and any download prompts; check Chrome's downloads for progress and completion. The extension does not confirm file completion or inspect the exported contents.

Missing, disabled or ambiguous controls stop the action. Only read-only readiness checks retry automatically. If the download reply is lost, check Chrome's downloads before trying again to avoid a duplicate. Each click handles one selected project; batch downloads are not implemented. No additional extension permissions are required.

## How automatic completion works

Before clicking Generate, the content script records the image sources already present and existing alerts. It then looks for exactly one new image that is fully loaded, at least 128 pixels in both dimensions, and in a nearby single-image container containing the exact scene prompt. Prompt whitespace is normalized. The container must not contain the editor, a video, or a visible progress indicator. The candidate must remain the same across polls at least one second apart. Signed URL query changes alone do not count as new media.

Missing prompt details, an unrecognized card layout, multiple matching outputs, new alerts, navigation, lost tracking, and a ten-minute timeout all prevent advancement. A cleared prompt, an enabled Generate button, or elapsed time alone never indicates success. This is a DOM-based matcher, not a server receipt: it still needs live validation against the current Flow layout, and manual activity during a run can confuse attribution.

## Markdown

Use one `# Project name`, then one unique `## Scene name` for each prompt. All text below a scene heading is sent literally until the next scene heading. No YAML front matter or fenced code blocks. Limits: 256 KB per file, 100 scenes, 12,000 characters per prompt. The project heading names the queue; rename the Flow project manually if desired.

```markdown
# Coastal Morning

## Scene 01
A cinematic still image of a coastal village at sunrise.

## Scene 02
A fisherman preparing his nets beside a wooden boat.
```

See [examples/scenes.md](examples/scenes.md) for a complete sample.

## Browser evidence still needed

**Save page diagnostics** remains available during a run. It exports visible control labels, image dimensions, nearby container structure and whether the current prompt can be matched. It does not export cookies, tokens, prompt-editor contents, or media URLs. Review its labels before sharing. If creation fails, save it from Flow home; if a completed image is not recognized, save it with that image and its prompt details visible. No need to repeatedly copy elements from DevTools.

## Development checks

Use the Node version in [.nvmrc](.nvmrc). There are no npm dependencies to install:

```sh
npm run check
npm test
```

Use `npm.cmd` in PowerShell when script execution is disabled. [GitHub Actions](.github/workflows/ci.yml) runs these same commands for pushes and pull requests. Tests cover parsing, ordering, save-before-send behavior, paused and interrupted runs, project creation, result matching, project selection and native download requests using a simulated DOM. Download tests cover delayed readiness, unavailable or ambiguous controls, changed or closed tabs, concurrent clicks and lost replies without automatic retries. They do not prove compatibility with the live Flow UI.

To check downloads in Chrome, reload the extension, refresh Flow home, load the project list and download one selected project. Confirm that the new tab opens the intended project and that Chrome shows the resulting file in its downloads. Wait for Chrome to report completion before closing the Flow tab.

Optional, if TypeScript is already installed:

```sh
tsc --allowJs --checkJs --noEmit --target es2022 --module nodenext --noUnusedLocals --noUnusedParameters extension/core.js extension/runner.js
```

This checks the core and runner modules only. A linter and full browser API type checking are not configured. Keep changes focused, run the checks above, and describe any manual browser validation with a pull request. Never add account data, generated diagnostics, or browser profiles to the repository.

## Project files

| Path | Purpose |
| --- | --- |
| `extension/` | Unpacked Chrome extension, including the panel, queue logic and Flow controls |
| `test/` | Node tests with simulated browser behavior |
| `examples/` | Sample Markdown input |
| [docs/prd.md](docs/prd.md) | Scope, behavior and remaining work |

## Privacy and permissions

The extension has access only to `https://flow.google.com/*`. It uses the signed-in page; it does not request passwords or copy authentication state. Scene prompts and progress are stored locally. Prompts are sent when you explicitly submit a scene or start/resume a queue. Removing the extension removes its saved queue.

## License

Licensed under the [MIT License](LICENSE).
