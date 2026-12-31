# Math Quiz Grader (web version)

Helps a math teacher grade handwritten quizzes and tests from one scan of the whole class. It works in Chrome or Edge on a computer.

**Nothing you load is sent to this website or to GitHub.** GitHub only delivers the page. The scans, names and grades stay in the browser on the computer you use.

**Never upload scans, class lists, answer keys, grades or backup files to this repository.** Anyone can read what is in it.

## Good to know

- Work is saved in one browser on one computer. Clearing that browser's site data deletes it. Use **Backups** in the app to keep a copy or to move a class to another computer.
- Use one tab at a time, and not a private window.
- Everybody with the link can open an empty copy of the app. They cannot see your classes.

## Chrome helper (desktop app only)

`chrome-helper` holds a small Chrome extension for the desktop version of Math Quiz Grader. It opens the Gemini chats for a class, adds the pictures, sends them and brings the replies back. It talks only to the desktop app on the same computer and to Gemini. **It does not work with this web version.** The desktop app shows how to install it on the Gemini page of a class.

## How it is made

It is a static website. The same Python code as the desktop version runs inside the browser with Pyodide. `app.zip` holds that code, `packages` holds the libraries it uses, and `pyodide` holds Python itself. See `NOTICES.md` for their licenses.
