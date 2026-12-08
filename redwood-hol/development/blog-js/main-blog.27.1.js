/* Oracle LiveLabs blog reader 27.1 */
"use strict";

const themeButton = document.querySelector("#themeToggle");
const themeKey = "livelabs-workshop-theme";

function setDarkMode(enabled) {
    document.documentElement.dataset.theme = enabled ? "dark" : "light";
    themeButton.setAttribute("aria-pressed", String(enabled));
    themeButton.title = enabled ? "Switch to light mode" : "Switch to dark mode";
}

try {
    setDarkMode(localStorage.getItem(themeKey) === "dark");
} catch {
    setDarkMode(false);
}
themeButton.addEventListener("click", () => {
    setDarkMode(document.documentElement.dataset.theme !== "dark");
    try {
        localStorage.setItem(themeKey, document.documentElement.dataset.theme);
    } catch {
        // The current page still uses the selected theme.
    }
});

document.querySelector('[data-lbl="copyright"]').textContent = "© " + new Date().getFullYear() + " Oracle";

async function readFile(path) {
    const response = await fetch(path);
    if (!response.ok) throw new Error("Could not load " + path);
    return response;
}

function addByline(article, manifest) {
    const author = manifest.author?.trim();
    const date = manifest["publish-date"]?.trim();
    const wordsPerMinute = 225;
    const wordCount = article.innerText.match(/\S+/g)?.length || 0;
    const minutes = Math.max(1, Math.ceil(wordCount / wordsPerMinute));

    const byline = document.createElement("p");
    byline.className = "article-byline";
    if (author) byline.append("By " + author + " · ");
    byline.append(minutes + " min read");
    if (date) {
        byline.append(" · ");
        const published = new Date(date + "T00:00:00Z");
        if (Number.isFinite(published.getTime()) && published.toISOString().slice(0, 10) === date) {
            const time = document.createElement("time");
            time.dateTime = date;
            time.textContent = published.toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });
            byline.append(time);
        } else {
            byline.append(date);
        }
    }
    const heading = article.querySelector("h1");
    if (heading) heading.after(byline);
    else article.prepend(byline);
}

async function renderBlog() {
    const article = document.querySelector("#article");
    try {
        const manifest = await (await readFile("manifest.json")).json();
        if (!Array.isArray(manifest.blog) || manifest.blog.length !== 1 || !manifest.blog[0]?.filename) {
            throw new Error("The manifest must name one Markdown article.");
        }
        const entry = manifest.blog[0];
        document.querySelector(".hol-Header-logo").textContent = manifest.blogtitle;
        document.title = [entry.title, manifest.blogtitle].filter(Boolean).join(" | ");
        document.querySelector('meta[name="description"]').content = entry.description || "";
        const markdown = await (await readFile(entry.filename)).text();
        const converter = new showdown.Converter({ tables: true, strikethrough: true, literalMidWordUnderscores: true });
        article.innerHTML = converter.makeHtml(markdown);
        if (!article.querySelector("h1") && entry.title) {
            const heading = document.createElement("h1");
            heading.textContent = entry.title;
            article.prepend(heading);
        }
        addByline(article, manifest);
        if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
    } catch (error) {
        console.error(error);
        article.textContent = "The article could not be loaded. Please try again later.";
    } finally {
        article.removeAttribute("aria-busy");
    }
}
renderBlog();
