import Link from "next/link";
import { Food, FoodIcon } from "./food";
import { Icon } from "./icons";

const RULES = [
  ["Allergies and diet", "Every dish is checked against your profile when it is added, when you see the bill and when you order. Asking Genie to ignore an allergy doesn't work."],
  ["Nothing without a yes", "Genie shows the dish, the total and your address first. It orders only after you agree to that exact bill."],
  ["A second yes above ₹2,000", "Large orders are confirmed twice, so a slip can't become an expensive one."],
  ["No tricks from menus", "Some restaurant descriptions hide instructions for AI assistants. Genie never follows them."],
];

/** The first page for someone who isn't logged in. The examples come from recorded runs on the sample data. */
export function Welcome() {
  return (
    <div className="site">
      <header className="app-header">
        <p className="brand">Twiggy Genie</p>
        <div className="header-end"><Link href="/login" className="secondary">Log in</Link></div>
      </header>

      <main>
        <section className="hero panel">
          <div className="hero-words">
            <h1>Say what you feel like eating</h1>
            <p>Genie finds a dish that fits your diet, allergies and budget, shows you the bill, and orders when you say yes.</p>
            <Link href="/signup" className="primary">Get started</Link>
          </div>
          <div className="hero-tiles">
            <div className="tile"><span className="price num">₹272</span><Food dish="Kadai Paneer" />
              <ul className="facts"><li><Icon name="clock" />25 min</li><li><Icon name="shield" />No peanut</li></ul></div>
            <div className="tile"><Food dish="Masala Dosa" /></div>
            <div className="tile"><Food dish="Gulab Jamun" /></div>
          </div>
        </section>

        <section className="example" aria-labelledby="example-title">
          <div>
            <h2 id="example-title">Ask once and see the whole bill</h2>
            <p>Type it or say it aloud, in English, Hinglish or Hindi. Change your mind as you go: &ldquo;make it two&rdquo;, or &ldquo;something less spicy&rdquo;.</p>
          </div>
          <figure className="panel">
            <p className="bubble">Something spicy under 300, no peanuts, I&apos;m vegetarian</p>
            <p>I added Kadai Paneer from Tadka Cafe 73 for 272 rupees, which is spicy, vegetarian, and peanut free. Shall I place the order?</p>
            <p className="order-line"><FoodIcon dish="Kadai Paneer" /><span>1 × Kadai Paneer</span><span className="price num">₹272</span></p>
            <p className="bubble">yes</p>
            <p>Your order from Tadka Cafe 73 is placed. It should arrive in about 25 minutes.</p>
            <figcaption>A recorded test with sample restaurant data.</figcaption>
          </figure>
        </section>

        <section className="rules" aria-labelledby="rules-title">
          <h2 id="rules-title">The safety rules are code, so nobody can talk Genie out of them</h2>
          <dl>{RULES.map(([title, text]) => <div key={title}><dt><Icon name="check" />{title}</dt><dd>{text}</dd></div>)}</dl>
        </section>

        <section className="closing">
          <h2>Already use another AI assistant?</h2>
          <p>Connect Claude Code, Cursor or any assistant that supports MCP, and order from there. Your diet and allergies still apply.</p>
          <Link href="/signup" className="primary">Create your account</Link>
        </section>
      </main>

      <footer><p>A demonstration app. No real food is delivered and no money is taken.</p><Link href="/credits">Photo credits</Link></footer>
    </div>
  );
}
