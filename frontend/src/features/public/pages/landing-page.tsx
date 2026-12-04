import {
  ArrowDown,
  ArrowRight,
  BedDouble,
  Church,
  Clock3,
  Gift,
  HeartHandshake,
  HeartPulse,
  Mail,
  MapPin,
  Menu,
  Music,
  Phone,
  Search,
  UsersRound,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import familyVisit from '../../../assets/family-visit-group.jpg'
import heartPoseGroup from '../../../assets/heart-pose-group.jpg'
import logo from '../../../assets/logo.png'
import ContactForm from '../components/contact-form'
import PhotoCarousel from '../components/photo-carousel'

const navigation = [
  { label: 'About', href: '#about' },
  { label: 'Life at the Home', href: '#activities' },
  { label: 'How to help', href: '#help' },
  { label: 'Contact', href: '#contact' },
]

const currentYear = new Date().getFullYear()

const activities = [
  {
    icon: Church,
    title: 'Prayer and companionship',
    description: 'Shared prayer, chapel gatherings and time together with the Home community.',
  },
  {
    icon: Music,
    title: 'Music and activities',
    description: 'Music, movement and creative activities that bring residents and visitors together.',
  },
  {
    icon: UsersRound,
    title: 'Visits from the community',
    description: 'Visits from families, parish groups and volunteers help residents stay connected.',
  },
]

function Header() {
  const [menuOpen, setMenuOpen] = useState(false)

  return (
    <header className="sticky top-0 z-30 border-b border-rose-200/80 bg-white/95 backdrop-blur">
      <div className="mx-auto flex min-h-[78px] max-w-7xl items-center justify-between gap-6 px-5 sm:px-8">
        <a aria-label="Kanlungan ni Maria home" className="flex items-center gap-3" href="#home">
          <img alt="" className="size-12 object-contain sm:size-14" src={logo} />
          <span className="flex flex-col">
            <span className="font-semibold tracking-tight text-wine-900 sm:text-lg">
              Kanlungan ni Maria
            </span>
            <span className="text-xs text-stone-600 sm:text-sm">Home for the Aged Inc.</span>
          </span>
        </a>

        <button
          aria-expanded={menuOpen}
          aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
          className="grid size-11 place-items-center rounded-xl text-wine-900 transition hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-900 md:hidden"
          onClick={() => setMenuOpen((open) => !open)}
          type="button"
        >
          {menuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
        </button>

        <nav
          aria-label="Main navigation"
          className={`${
            menuOpen ? 'flex' : 'hidden'
          } absolute inset-x-0 top-full flex-col gap-1 border-b border-rose-200 bg-white p-4 shadow-lg md:static md:flex md:flex-row md:items-center md:gap-8 md:border-0 md:bg-transparent md:p-0 md:shadow-none`}
        >
          {navigation.map((item) => (
            <a
              className="rounded-lg px-3 py-3 text-sm font-semibold text-stone-700 transition hover:bg-rose-50 hover:text-wine-900 md:px-0 md:py-2 md:hover:bg-transparent"
              href={item.href}
              key={item.href}
              onClick={() => setMenuOpen(false)}
            >
              {item.label}
            </a>
          ))}
        </nav>
      </div>
    </header>
  )
}

function Feature({
  icon: Icon,
  title,
  text,
}: {
  icon: LucideIcon
  title: string
  text: string
}) {
  return (
    <article className="border-b border-rose-200 px-5 py-6 last:border-b-0 sm:px-7 md:border-b-0 md:border-r md:last:border-r-0">
      <Icon aria-hidden="true" className="text-wine-800" size={24} strokeWidth={1.8} />
      <h2 className="mt-3 font-semibold text-ink">{title}</h2>
      <p className="mt-1 text-sm leading-6 text-stone-600">{text}</p>
    </article>
  )
}

function ContactDetail({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon
  title: string
  children: ReactNode
}) {
  return (
    <div className="flex gap-4">
      <Icon aria-hidden="true" className="mt-0.5 shrink-0 text-wine-800" size={21} />
      <div>
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        <div className="mt-1 text-sm leading-6 text-stone-600">{children}</div>
      </div>
    </div>
  )
}

export default function LandingPage() {
  return (
    <div className="overflow-hidden">
      <Header />

      <main>
        <section
          className="relative isolate bg-rose-50"
          id="home"
        >
          <div className="mx-auto grid min-h-[590px] max-w-7xl items-center gap-10 px-5 py-16 sm:px-8 lg:grid-cols-[1fr_0.95fr] lg:gap-14 lg:py-20">
            <div className="relative z-10">
              <p className="mb-5 text-sm font-bold uppercase tracking-[0.16em] text-wine-800">
                Antipolo City, Rizal <span className="mx-2 text-rose-700">·</span> Since 2002
              </p>
              <h1 className="max-w-2xl font-display text-5xl leading-[1.08] tracking-tight text-ink sm:text-6xl lg:text-[4.25rem]">
                A home filled with
                <span className="mt-2 block italic text-wine-800">care and compassion</span>
              </h1>
              <p className="mt-6 max-w-xl text-base leading-7 text-stone-700 sm:text-lg sm:leading-8">
                A place of shelter, care and belonging for older adults. Discover the life of our
                Home and learn how you can help our residents live with comfort and dignity.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-4">
                <a
                  className="inline-flex min-h-12 items-center gap-3 rounded-xl bg-wine-900 px-5 font-semibold text-white shadow-sm transition hover:bg-wine-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-900"
                  href="#contact"
                >
                  Get in touch <ArrowRight aria-hidden="true" size={18} />
                </a>
                <a
                  className="inline-flex min-h-12 items-center gap-2 rounded-xl px-4 font-semibold text-wine-900 transition hover:bg-white/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-900"
                  href="#about"
                >
                  Learn about the Home <ArrowDown aria-hidden="true" size={17} />
                </a>
              </div>
            </div>

            <div className="relative mx-auto h-[360px] w-full max-w-[570px] sm:h-[460px]">
              <img
                alt="Residents and visitors sharing time at the Home"
                className="absolute right-0 top-0 h-[70%] w-[78%] rounded-[2rem] border-4 border-white object-cover shadow-xl"
                fetchPriority="high"
                src={heartPoseGroup}
              />
              <img
                alt="A group visiting Kanlungan ni Maria"
                className="absolute bottom-0 left-0 h-[58%] w-[70%] rounded-[2rem] border-4 border-white object-cover shadow-2xl"
                src={familyVisit}
              />
              <div className="absolute bottom-5 right-0 flex max-w-[250px] items-center gap-3 rounded-2xl border border-rose-100 bg-white px-4 py-3 shadow-lg sm:bottom-8">
                <img alt="" className="size-11 shrink-0 object-contain" src={logo} />
                <p className="text-sm leading-5 text-stone-700">
                  <strong className="text-wine-900">Kanlungan</strong> means shelter.
                  <br />
                  <span className="italic">Ni Maria</span>, of Mary.
                </p>
              </div>
            </div>
          </div>
        </section>

        <section
          aria-label="Care and community at the Home"
          className="mx-auto grid max-w-7xl border-b border-rose-200 sm:grid-cols-2 md:grid-cols-4"
        >
          <Feature
            icon={BedDouble}
            text="A safe place to stay, with meals and a bed to rest."
            title="A home"
          />
          <Feature
            icon={HeartPulse}
            text="Caregivers and a nurse support residents' daily well-being."
            title="Daily care"
          />
          <Feature
            icon={Search}
            text="Social workers trace relatives and support family reunification."
            title="Family tracing"
          />
          <Feature
            icon={Church}
            text="Prayer, chapel gatherings and visits from the community."
            title="Faith and community"
          />
        </section>

        <section
          className="mx-auto grid max-w-7xl gap-10 px-5 py-20 sm:px-8 lg:grid-cols-[1.1fr_0.9fr] lg:gap-16 lg:py-28"
          id="about"
        >
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-wine-800">
              About the Home
            </p>
            <h2 className="mt-4 max-w-2xl font-display text-4xl leading-tight text-ink sm:text-5xl">
              A place to find shelter, care and connection
            </h2>
            <p className="mt-6 max-w-2xl leading-7 text-stone-700">
              Kanlungan ni Maria - Home for the Aged Inc. provides a home for older adults who need
              shelter and support. The Home's staff care for residents and help organize the daily
              services they rely on.
            </p>
            <p className="mt-4 max-w-2xl leading-7 text-stone-700">
              Social workers support each resident's case and, when appropriate, work to trace
              relatives and restore family ties. Care is centered on each person's dignity,
              well-being and sense of belonging.
            </p>
            <div className="mt-8 grid gap-4 sm:grid-cols-2">
              <article className="rounded-2xl border border-rose-200 bg-white p-5">
                <h3 className="font-display text-xl text-wine-900">Kanlungan</h3>
                <p className="mt-2 text-sm leading-6 text-stone-600">
                  Shelter and refuge - a place where someone is held and protected.
                </p>
              </article>
              <article className="rounded-2xl border border-rose-200 bg-white p-5">
                <h3 className="font-display text-xl text-wine-900">ni Maria</h3>
                <p className="mt-2 text-sm leading-6 text-stone-600">
                  Of Mary, reflecting the Home's devotion to the Blessed Mother.
                </p>
              </article>
            </div>
          </div>

          <aside className="rounded-[2rem] border border-rose-100 bg-rose-50 p-6 sm:p-8">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-wine-800">
              Our purpose
            </p>
            <div className="mt-6 space-y-6">
              <div className="flex gap-4">
                <BedDouble aria-hidden="true" className="mt-1 shrink-0 text-wine-800" size={21} />
                <div>
                  <h3 className="font-semibold text-ink">Offer a safe home</h3>
                  <p className="mt-1 text-sm leading-6 text-stone-600">
                    Provide shelter and a dignified home for older adults in need.
                  </p>
                </div>
              </div>
              <div className="flex gap-4">
                <HeartPulse aria-hidden="true" className="mt-1 shrink-0 text-wine-800" size={21} />
                <div>
                  <h3 className="font-semibold text-ink">Support well-being</h3>
                  <p className="mt-1 text-sm leading-6 text-stone-600">
                    Coordinate daily care and health support for residents.
                  </p>
                </div>
              </div>
              <div className="flex gap-4">
                <HeartHandshake
                  aria-hidden="true"
                  className="mt-1 shrink-0 text-wine-800"
                  size={21}
                />
                <div>
                  <h3 className="font-semibold text-ink">Nurture connection</h3>
                  <p className="mt-1 text-sm leading-6 text-stone-600">
                    Welcome the community and support family tracing where possible.
                  </p>
                </div>
              </div>
            </div>
          </aside>
        </section>

        <section className="bg-white px-5 py-20 sm:px-8 sm:py-24" id="activities">
          <div className="mx-auto max-w-7xl">
            <div className="max-w-3xl">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-wine-800">
                Life at the Home
              </p>
              <h2 className="mt-4 font-display text-4xl leading-tight text-ink sm:text-5xl">
                Meaningful days, shared together
              </h2>
              <p className="mt-4 max-w-2xl leading-7 text-stone-600">
                Community visits and activities create moments of companionship, joy and connection
                for residents.
              </p>
            </div>

            <div className="mt-10 grid gap-4 md:grid-cols-3">
              {activities.map(({ icon: Icon, title, description }) => (
                <article
                  className="rounded-2xl border border-rose-200 bg-rose-50/60 p-6 sm:p-7"
                  key={title}
                >
                  <span className="grid size-12 place-items-center rounded-2xl bg-white text-wine-800 shadow-sm">
                    <Icon aria-hidden="true" size={23} strokeWidth={1.8} />
                  </span>
                  <h3 className="mt-5 text-lg font-semibold text-ink">{title}</h3>
                  <p className="mt-2 text-sm leading-6 text-stone-600">{description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-rose-50 px-5 py-20 sm:px-8 sm:py-24" id="gallery">
          <div className="mx-auto max-w-7xl">
            <div className="mb-10 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-wine-800">
                  Gallery
                </p>
                <h2 className="mt-3 font-display text-4xl leading-tight text-ink sm:text-5xl">
                  Moments from the Home
                </h2>
              </div>
              <p className="max-w-md leading-7 text-stone-600">
                A glimpse of visits, shared activities and everyday community life at Kanlungan ni
                Maria.
              </p>
            </div>
            <PhotoCarousel />
          </div>
        </section>

        <section className="bg-wine-950 px-5 py-20 text-white sm:px-8 sm:py-24" id="help">
          <div className="mx-auto max-w-7xl">
            <div className="max-w-3xl">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-rose-200">
                How to help
              </p>
              <h2 className="mt-4 font-display text-4xl leading-tight sm:text-5xl">
                Every act of kindness matters
              </h2>
              <p className="mt-4 max-w-2xl leading-7 text-rose-100">
                The Home welcomes support, in-kind donations and visits from the community. Please
                contact the Home first so staff can coordinate and record every contribution.
              </p>
            </div>

            <div className="mt-9 grid gap-4 md:grid-cols-3">
              <article className="rounded-2xl border border-white/15 bg-white/5 p-6">
                <Gift aria-hidden="true" className="text-rose-200" size={26} />
                <h3 className="mt-4 text-lg font-semibold">Give in kind</h3>
                <p className="mt-2 text-sm leading-6 text-rose-100">
                  Ask the Home about current needs such as food, hygiene items, cleaning supplies or
                  medicines.
                </p>
              </article>
              <article className="rounded-2xl border border-white/15 bg-white/5 p-6">
                <HeartHandshake aria-hidden="true" className="text-rose-200" size={26} />
                <h3 className="mt-4 text-lg font-semibold">Visit or volunteer</h3>
                <p className="mt-2 text-sm leading-6 text-rose-100">
                  Get in touch to arrange a visit or ask how you can share your time with residents.
                </p>
              </article>
              <article className="rounded-2xl border border-white/15 bg-white/5 p-6">
                <Mail aria-hidden="true" className="text-rose-200" size={26} />
                <h3 className="mt-4 text-lg font-semibold">Contact the Home</h3>
                <p className="mt-2 text-sm leading-6 text-rose-100">
                  Staff can confirm donation arrangements and the best way to help.
                </p>
              </article>
            </div>

            <div className="mt-8 flex gap-4 rounded-2xl border border-rose-200/25 bg-rose-100/10 p-5 sm:p-6">
              <Clock3 aria-hidden="true" className="mt-0.5 shrink-0 text-rose-200" size={22} />
              <p className="text-sm leading-6 text-rose-50 sm:text-base">
                <strong className="text-white">Please contact the Home before sending a donation.</strong>{' '}
                Donation details, including bank information, can change. Staff also need to record
                donations and donor information.
              </p>
            </div>

            <a
              className="mt-8 inline-flex min-h-12 items-center gap-3 rounded-xl bg-white px-5 font-semibold text-wine-950 transition hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              href="#contact"
            >
              Ask how to help <ArrowRight aria-hidden="true" size={18} />
            </a>
          </div>
        </section>

        <section className="mx-auto grid max-w-7xl gap-10 px-5 py-20 sm:px-8 sm:py-24 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16" id="contact">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-wine-800">
              Contact us
            </p>
            <h2 className="mt-4 font-display text-4xl leading-tight text-ink sm:text-5xl">
              We would be glad to hear from you
            </h2>
            <p className="mt-4 leading-7 text-stone-600">
              Please message us to ask about visits, volunteering or donations. Visits should be
              arranged with the Home in advance.
            </p>

            <div className="mt-8 space-y-6">
              <ContactDetail icon={MapPin} title="Address">
                #92 Mangga Drive, Nayong Silangan Subdivision, Antipolo, Philippines
              </ContactDetail>
              <ContactDetail icon={Phone} title="Phone">
                <a className="hover:text-wine-900" href="tel:+639153282202">
                  0915 328 2202
                </a>
              </ContactDetail>
              <ContactDetail icon={Mail} title="Email">
                <a
                  className="break-all hover:text-wine-900"
                  href="mailto:kanlunganmaria2002@gmail.com"
                >
                  kanlunganmaria2002@gmail.com
                </a>
              </ContactDetail>
              <ContactDetail icon={Clock3} title="Visiting">
                By appointment. Please contact the Home before coming with a group.
              </ContactDetail>
            </div>
          </div>

          <ContactForm />
        </section>
      </main>

      <footer className="bg-wine-950 text-white">
        <div className="mx-auto grid max-w-7xl gap-10 px-5 py-12 sm:px-8 md:grid-cols-[1.3fr_0.8fr_1fr]">
          <div>
            <a aria-label="Return to the top of the page" className="flex items-center gap-3" href="#home">
              <img alt="" className="size-14 object-contain" src={logo} />
              <span>
                <span className="block font-semibold">Kanlungan ni Maria</span>
                <span className="text-sm text-rose-100">Home for the Aged Inc.</span>
              </span>
            </a>
            <p className="mt-4 max-w-md text-sm leading-6 text-rose-100">
              A home for abandoned, neglected and indigent older adults in Antipolo, Rizal. Serving
              the community since 2002.
            </p>
          </div>

          <div>
            <h2 className="text-sm font-bold uppercase tracking-wider text-rose-200">Explore</h2>
            <div className="mt-4 flex flex-col items-start gap-3 text-sm text-rose-50">
              {navigation.map((item) => (
                <a className="transition hover:text-white hover:underline" href={item.href} key={item.href}>
                  {item.label}
                </a>
              ))}
            </div>
          </div>

          <div>
            <h2 className="text-sm font-bold uppercase tracking-wider text-rose-200">Get in touch</h2>
            <address className="mt-4 space-y-3 text-sm not-italic leading-6 text-rose-50">
              <p>#92 Mangga Drive, Nayong Silangan Subdivision, Antipolo, Philippines</p>
              <a className="block hover:underline" href="tel:+639153282202">
                0915 328 2202
              </a>
              <a className="block break-all hover:underline" href="mailto:kanlunganmaria2002@gmail.com">
                kanlunganmaria2002@gmail.com
              </a>
              <a
                className="inline-flex items-center gap-2 hover:underline"
                href="https://www.facebook.com/kanlungannimaria"
                rel="noopener noreferrer"
                target="_blank"
              >
                Official Facebook page <ArrowRight aria-hidden="true" size={15} />
              </a>
            </address>
          </div>
        </div>

        <div className="border-t border-white/15 px-5 py-5 text-center text-xs text-rose-100 sm:px-8">
          © {currentYear} Kanlungan ni Maria - Home for the Aged Inc.
        </div>
      </footer>
    </div>
  )
}
