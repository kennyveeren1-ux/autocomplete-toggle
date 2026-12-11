# Publishing checklist

This file is for maintainers. It is excluded from the `.vsix` package.

## 1. Placeholders (already filled in)

Publisher `Kenny2512`, GitHub `kennyveeren1-ux` and the name in `LICENSE` are set. If you ever change any of them, update these places:

| File | What to change |
|---|---|
| `package.json` → `publisher` | Your Marketplace publisher ID (step 3). |
| `package.json` → `repository`, `bugs`, `homepage` | Your real GitHub repository URLs. |
| `src/test/integration/extension.test.ts` → `EXTENSION_ID` | `<your-publisher-id>.autocomplete-toggle` |
| `LICENSE` | Replace `Kenny`. |
| `README.md` → "Reporting issues" | Your issues URL. |
| `images/icon.png` | Optional: replace with your own 128×128 or larger **PNG**. The Marketplace does not accept SVG icons. |

Also check:

- **`displayName` must be unique on the Marketplace.** Search <https://marketplace.visualstudio.com/vscode> for "Autocomplete Toggle" before you publish. If the name is taken, choose a more distinctive one (for example "Autocomplete Switch" or "Quiet Suggestions") and update `displayName` and the README title.
- `version` follows semantic versioning. Add a `CHANGELOG.md` entry for every release.

## 2. Build, test and package

```bash
npm install
npm run compile
npm test               # unit tests (fast, offline)
npm run test:vscode    # integration tests in a downloaded copy of VS Code
npm run package        # creates autocomplete-toggle-<version>.vsix
```

Install the `.vsix` locally (`code --install-extension autocomplete-toggle-1.0.0.vsix`) and try it on each platform you can.

## 3. Create a publisher

1. Sign in at <https://marketplace.visualstudio.com/manage> with a Microsoft account.
2. Select **Create publisher**. Choose an ID (lowercase, no spaces). You cannot change it later.
3. Put that ID into `package.json` → `publisher`, then run `npm run package` again.

## 4. Publish

### Option A: upload in the browser (simplest, no token needed)

1. Go to <https://marketplace.visualstudio.com/manage/publishers/your-publisher-id>.
2. Select **New extension → Visual Studio Code** and upload the `.vsix`.
3. The Marketplace verifies the package (usually a few minutes). Then the extension appears at
   `https://marketplace.visualstudio.com/items?itemName=<publisher>.autocomplete-toggle`.

To release an update, bump `version`, rebuild the `.vsix`, and use **Update** on the same page.

### Option B: automated publishing with `vsce`

Azure DevOps **global** Personal Access Tokens (scope "All accessible organizations") are retired as of **1 December 2026**. Microsoft now recommends **Trusted Publishing** (GitHub Actions OIDC) or Microsoft Entra ID (`vsce publish --azure-credential`) instead of PATs. Follow the current guide:
<https://code.visualstudio.com/api/working-with-extensions/publishing-extension>

## 5. Optional: Open VSX

VSCodium and some other VS Code-compatible editors install extensions from <https://open-vsx.org>. You can publish the same `.vsix` there with `npx ovsx publish`. It needs an Open VSX account and token.
