<!DOCTYPE html>
<html lang="en" class="scroll-smooth">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Terms & Conditions and Privacy Policy</title>
    <!-- Tailwind CSS -->
    <script src="https://cdn.tailwindcss.com"></script>
    <!-- Google Fonts -->
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
    <!-- FontAwesome Icons -->
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
    
    <script>
        tailwind.config = {
            theme: {
                extend: {
                    fontFamily: {
                        sans: ['"Plus Jakarta Sans"', 'sans-serif'],
                        mono: ['"JetBrains Mono"', 'monospace'],
                    },
                    colors: {
                        brand: {
                            50: '#f0f6ff',
                            400: '#38bdf8',
                            500: '#3b82f6',
                            600: '#2563eb',
                            900: '#0f172a',
                            accent: '#6366f1',
                            cyan: '#06b6d4',
                            danger: '#f43f5e'
                        }
                    }
                }
            }
        }
    </script>
    <style>
        /* Custom scrollbar for dark tech theme */
        ::-webkit-scrollbar {
            width: 8px;
            height: 8px;
        }
        ::-webkit-scrollbar-track {
            background: #090d16;
        }
        ::-webkit-scrollbar-thumb {
            background: #1e293b;
            border-radius: 4px;
        }
        ::-webkit-scrollbar-thumb:hover {
            background: #334155;
        }
        .glow-effect {
            box-shadow: 0 0 25px -5px rgba(59, 130, 246, 0.15);
        }
        .glow-effect-red {
            box-shadow: 0 0 25px -5px rgba(244, 63, 94, 0.15);
        }
        .glass-card {
            background: rgba(15, 23, 42, 0.75);
            backdrop-filter: blur(12px);
            border: 1px solid rgba(255, 255, 255, 0.08);
        }
        .highlight-match {
            background-color: rgba(59, 130, 246, 0.3);
            color: #60a5fa;
            padding: 0 2px;
            border-radius: 2px;
        }
    </style>
</head>
<body class="bg-[#070a12] text-slate-300 font-sans selection:bg-brand-500 selection:text-white min-h-screen flex flex-col justify-between relative overflow-x-hidden">

    <!-- Top Action Bar -->
    <div class="w-full bg-slate-900/60 border-b border-slate-800/80 backdrop-blur-md relative z-20 px-4 sm:px-6 lg:px-8 py-3">
        <div class="max-w-7xl mx-auto flex items-center justify-center">
            <a href="https://dashboard.bps-pmnet.com/" class="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-brand-600/20 hover:bg-brand-600/30 border border-brand-500/30 text-brand-400 hover:text-white text-xs sm:text-sm font-semibold transition-all">
                <i class="fa-solid fa-link"></i>
                Link Account
            </a>
        </div>
    </div>

    <!-- Main Content Container -->
    <main class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 relative z-10 flex-1 w-full">
        
        <!-- Hero Section -->
        <div class="text-center max-w-3xl mx-auto mb-10 sm:mb-14">
            <div class="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-brand-500/10 border border-brand-500/20 text-brand-400 text-xs font-semibold uppercase tracking-wider mb-4">
                <i class="fa-solid fa-scale-balanced text-xs"></i> Transparency & Usage Policy
            </div>
            <h1 class="text-3xl sm:text-5xl font-extrabold text-white tracking-tight mb-4 leading-tight">
                Terms of Service & <span class="text-transparent bg-clip-text bg-gradient-to-r from-brand-400 via-brand-cyan to-indigo-400">Privacy Policy</span>
            </h1>
            <p class="text-slate-400 text-sm sm:text-base leading-relaxed">
                Everything you need to know about using our services, how we handle user conduct, and our commitment to minimal data collection.
            </p>
            <div class="mt-4 text-xs font-mono text-slate-500 flex items-center justify-center gap-2">
                <i class="fa-regular fa-clock"></i> Last Updated: October 15, 2026
            </div>
        </div>

        <!-- Key Takeaways / Summary Cards Grid -->
        <div class="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6 mb-12">
            <!-- Card 1: Minimal Data -->
            <div class="glass-card p-5 sm:p-6 rounded-2xl border border-slate-800 hover:border-slate-700 transition-all glow-effect group relative overflow-hidden">
                <div class="absolute top-0 right-0 w-24 h-24 bg-brand-500/5 rounded-full blur-2xl group-hover:bg-brand-500/10 transition-all"></div>
                <div class="w-10 h-10 rounded-xl bg-brand-500/10 text-brand-400 flex items-center justify-center mb-4 text-lg border border-brand-500/20">
                    <i class="fa-solid fa-database"></i>
                </div>
                <h3 class="text-white font-bold text-base mb-1">Minimal Data Collection</h3>
                <p class="text-slate-400 text-xs sm:text-sm leading-relaxed">
                    We only collect basic connection details required for online interactions. We do not harvest personal identity details or profiles.
                </p>
            </div>

            <!-- Card 2: IP Address Usage & Banning -->
            <div class="glass-card p-5 sm:p-6 rounded-2xl border border-slate-800 hover:border-slate-700 transition-all glow-effect-red group relative overflow-hidden">
                <div class="absolute top-0 right-0 w-24 h-24 bg-rose-500/5 rounded-full blur-2xl group-hover:bg-rose-500/10 transition-all"></div>
                <div class="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-400 flex items-center justify-center mb-4 text-lg border border-rose-500/20">
                    <i class="fa-solid fa-user-slash"></i>
                </div>
                <h3 class="text-white font-bold text-base mb-1">IP Addresses & Banning</h3>
                <p class="text-slate-400 text-xs sm:text-sm leading-relaxed">
                    IP addresses are strictly logged to safeguard server infrastructure, identify malicious activity, and enforce platform access bans.
                </p>
            </div>

            <!-- Card 3: Zero Data Selling -->
            <div class="glass-card p-5 sm:p-6 rounded-2xl border border-slate-800 hover:border-slate-700 transition-all glow-effect group relative overflow-hidden">
                <div class="absolute top-0 right-0 w-24 h-24 bg-indigo-500/5 rounded-full blur-2xl group-hover:bg-indigo-500/10 transition-all"></div>
                <div class="w-10 h-10 rounded-xl bg-indigo-500/10 text-indigo-400 flex items-center justify-center mb-4 text-lg border border-indigo-500/20">
                    <i class="fa-solid fa-lock"></i>
                </div>
                <h3 class="text-white font-bold text-base mb-1">No Data Monetization</h3>
                <p class="text-slate-400 text-xs sm:text-sm leading-relaxed">
                    Your technical information is never sold, rented, or shared with third-party advertisers or data brokers for marketing purposes.
                </p>
            </div>
        </div>

        <!-- Sticky Layout Section (Sidebar TOC + Content Body) -->
        <div class="lg:grid lg:grid-cols-12 lg:gap-10 items-start">
            
            <!-- Sidebar Table of Contents -->
            <aside class="lg:col-span-4 mb-8 lg:mb-0 lg:sticky lg:top-24">
                <div class="glass-card rounded-2xl p-5 border border-slate-800 space-y-4">
                    <div class="flex items-center justify-between pb-3 border-b border-slate-800/80">
                        <span class="text-xs font-mono uppercase tracking-wider text-slate-400 font-semibold flex items-center gap-2">
                            <i class="fa-solid fa-list-ul text-brand-400"></i> Navigation
                        </span>
                        <span id="searchResultCount" class="text-xs text-brand-400 hidden"></span>
                    </div>

                    <!-- Jump Tabs -->
                    <nav class="space-y-1 font-medium text-xs sm:text-sm" id="tocNav">
                        <div class="text-[11px] font-mono uppercase text-slate-500 pt-1 pb-1 tracking-wider font-semibold">Terms & Conditions</div>
                        <a href="#acceptance" class="toc-link block px-3 py-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/60 transition-all flex items-center gap-2">
                            <span class="w-1.5 h-1.5 rounded-full bg-slate-600"></span> 1. Acceptance of Terms
                        </a>
                        <a href="#conduct" class="toc-link block px-3 py-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/60 transition-all flex items-center gap-2">
                            <span class="w-1.5 h-1.5 rounded-full bg-slate-600"></span> 2. User Conduct Rules
                        </a>
                        <a href="#banning" class="toc-link block px-3 py-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/60 transition-all flex items-center gap-2 text-rose-400 hover:text-rose-300">
                            <span class="w-1.5 h-1.5 rounded-full bg-rose-500"></span> 3. Moderation & IP Bans
                        </a>
                        <a href="#disclaimer" class="toc-link block px-3 py-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/60 transition-all flex items-center gap-2">
                            <span class="w-1.5 h-1.5 rounded-full bg-slate-600"></span> 4. Limitation of Liability
                        </a>

                        <div class="text-[11px] font-mono uppercase text-slate-500 pt-4 pb-1 tracking-wider font-semibold">Privacy Policy</div>
                        <a href="#data-collection" class="toc-link block px-3 py-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/60 transition-all flex items-center gap-2">
                            <span class="w-1.5 h-1.5 rounded-full bg-slate-600"></span> 1. Data We Collect
                        </a>
                        <a href="#ip-logging" class="toc-link block px-3 py-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/60 transition-all flex items-center gap-2 text-brand-400 hover:text-brand-300">
                            <span class="w-1.5 h-1.5 rounded-full bg-brand-500"></span> 2. Purpose of IP Logging
                        </a>
                        <a href="#data-sharing" class="toc-link block px-3 py-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/60 transition-all flex items-center gap-2">
                            <span class="w-1.5 h-1.5 rounded-full bg-slate-600"></span> 3. Third-Party Sharing
                        </a>
                        <a href="#security" class="toc-link block px-3 py-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/60 transition-all flex items-center gap-2">
                            <span class="w-1.5 h-1.5 rounded-full bg-slate-600"></span> 4. Security & Retention
                        </a>
                        <a href="#contact" class="toc-link block px-3 py-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/60 transition-all flex items-center gap-2">
                            <span class="w-1.5 h-1.5 rounded-full bg-slate-600"></span> 5. Contact Information
                        </a>
                    </nav>
                </div>
            </aside>

            <!-- Legal Text Content Column -->
            <div class="lg:col-span-8 space-y-12" id="legalContent">

                <!-- SECTION 1: TERMS & CONDITIONS -->
                <section class="space-y-8">
                    <div class="border-b border-slate-800 pb-4 flex items-center justify-between">
                        <div class="flex items-center space-x-3">
                            <div class="p-2 rounded-lg bg-brand-500/10 text-brand-400 border border-brand-500/20">
                                <i class="fa-solid fa-gavel text-xl"></i>
                            </div>
                            <h2 class="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                                Terms and Conditions
                            </h2>
                        </div>
                        <span class="text-xs font-mono text-slate-500">Part I</span>
                    </div>

                    <!-- Clause 1 -->
                    <div id="acceptance" class="legal-section glass-card p-6 rounded-2xl border border-slate-800/80 space-y-3 relative group">
                        <div class="flex items-center justify-between">
                            <h3 class="text-lg font-bold text-white flex items-center gap-2">
                                <span class="font-mono text-xs text-brand-400 bg-brand-500/10 px-2 py-0.5 rounded border border-brand-500/20">1.0</span>
                                Acceptance of Terms
                            </h3>
                            <button onclick="copySectionLink('acceptance')" class="text-slate-600 hover:text-slate-300 text-xs transition-all" title="Copy section link">
                                <i class="fa-solid fa-link"></i>
                            </button>
                        </div>
                        <p class="text-slate-300 text-sm leading-relaxed">
                            By accessing or using our website, services, or online infrastructure, you confirm that you have read, understood, and agreed to be legally bound by these Terms & Conditions. If you do not agree with any portion of these terms, you are prohibited from further accessing or utilizing our online services.
                        </p>
                    </div>

                    <!-- Clause 2 -->
                    <div id="conduct" class="legal-section glass-card p-6 rounded-2xl border border-slate-800/80 space-y-3 relative group">
                        <div class="flex items-center justify-between">
                            <h3 class="text-lg font-bold text-white flex items-center gap-2">
                                <span class="font-mono text-xs text-brand-400 bg-brand-500/10 px-2 py-0.5 rounded border border-brand-500/20">2.0</span>
                                User Conduct & Acceptable Use
                            </h3>
                            <button onclick="copySectionLink('conduct')" class="text-slate-600 hover:text-slate-300 text-xs transition-all" title="Copy section link">
                                <i class="fa-solid fa-link"></i>
                            </button>
                        </div>
                        <p class="text-slate-300 text-sm leading-relaxed">
                            You agree to utilize our platform solely for lawful purposes. You are strictly prohibited from engaging in any behavior that threatens the operational stability, accessibility, or security of our services, including but not limited to:
                        </p>
                        <ul class="list-disc list-inside text-sm text-slate-400 space-y-1.5 pl-2">
                            <li>Executing Distributed Denial of Service (DDoS) attacks, port scans, or vulnerability probes.</li>
                            <li>Attempting unauthorized access to servers, databases, or fellow user sessions.</li>
                            <li>Automating scraping or spamming requests that exceed reasonable operational capacity.</li>
                            <li>Using the service to distribute malicious code, trojans, or unlawful material.</li>
                        </ul>
                    </div>

                    <!-- Clause 3: HIGHLIGHTED BANNING CLAUSE -->
                    <div id="banning" class="legal-section glass-card p-6 rounded-2xl border-2 border-rose-500/40 bg-rose-950/10 space-y-4 relative group">
                        <div class="flex items-center justify-between">
                            <h3 class="text-lg font-bold text-white flex items-center gap-2">
                                <span class="font-mono text-xs text-rose-400 bg-rose-500/20 px-2 py-0.5 rounded border border-rose-500/30">3.0</span>
                                Access Moderation & Enforcement (IP Banning)
                            </h3>
                            <button onclick="copySectionLink('banning')" class="text-slate-500 hover:text-slate-300 text-xs transition-all" title="Copy section link">
                                <i class="fa-solid fa-link"></i>
                            </button>
                        </div>
                        <div class="p-4 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-200 text-xs font-mono flex items-start gap-3">
                            <i class="fa-solid fa-circle-exclamation text-rose-400 text-base mt-0.5"></i>
                            <div>
                                <strong class="block text-rose-300 font-bold mb-0.5">Enforcement Notice:</strong>
                                Access to our online infrastructure is a privilege, not a right. We actively monitor server connections to preserve platform security.
                            </div>
                        </div>
                        <p class="text-slate-300 text-sm leading-relaxed">
                            To protect our platform and users from abuse, malicious traffic, or repeated violations of these terms, we reserve the right to suspend or permanently block any connecting entity. 
                        </p>
                        <p class="text-slate-300 text-sm leading-relaxed">
                            <strong class="text-white">IP Address Restrictions:</strong> Moderation and access bans are strictly enforced at the network level using <span class="text-rose-400 font-mono font-medium">IP Address filtering</span>. If an IP address is linked to malicious, automated, or prohibited activity, that IP address will be permanently or temporarily blacklisted from initiating connections to our servers.
                        </p>
                    </div>

                    <!-- Clause 4 -->
                    <div id="disclaimer" class="legal-section glass-card p-6 rounded-2xl border border-slate-800/80 space-y-3 relative group">
                        <div class="flex items-center justify-between">
                            <h3 class="text-lg font-bold text-white flex items-center gap-2">
                                <span class="font-mono text-xs text-brand-400 bg-brand-500/10 px-2 py-0.5 rounded border border-brand-500/20">4.0</span>
                                Limitation of Liability & Disclaimers
                            </h3>
                            <button onclick="copySectionLink('disclaimer')" class="text-slate-600 hover:text-slate-300 text-xs transition-all" title="Copy section link">
                                <i class="fa-solid fa-link"></i>
                            </button>
                        </div>
                        <p class="text-slate-300 text-sm leading-relaxed">
                            Our services are provided on an <strong>"AS IS"</strong> and <strong>"AS AVAILABLE"</strong> basis without warranties of any kind, whether express or implied. Under no circumstances shall the operator be liable for direct, indirect, incidental, or consequential damages resulting from your access to, or inability to access, our online environment or network.
                        </p>
                    </div>
                </section>


                <!-- SECTION 2: PRIVACY POLICY -->
                <section class="space-y-8 pt-6">
                    <div class="border-b border-slate-800 pb-4 flex items-center justify-between">
                        <div class="flex items-center space-x-3">
                            <div class="p-2 rounded-lg bg-brand-cyan/10 text-brand-cyan border border-brand-cyan/20">
                                <i class="fa-solid fa-user-shield text-xl"></i>
                            </div>
                            <h2 class="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                                Privacy Policy
                            </h2>
                        </div>
                        <span class="text-xs font-mono text-slate-500">Part II</span>
                    </div>

                    <!-- Clause 1 -->
                    <div id="data-collection" class="legal-section glass-card p-6 rounded-2xl border border-slate-800/80 space-y-3 relative group">
                        <div class="flex items-center justify-between">
                            <h3 class="text-lg font-bold text-white flex items-center gap-2">
                                <span class="font-mono text-xs text-brand-cyan bg-brand-cyan/10 px-2 py-0.5 rounded border border-brand-cyan/20">1.0</span>
                                Data We Collect
                            </h3>
                            <button onclick="copySectionLink('data-collection')" class="text-slate-600 hover:text-slate-300 text-xs transition-all" title="Copy section link">
                                <i class="fa-solid fa-link"></i>
                            </button>
                        </div>
                        <p class="text-slate-300 text-sm leading-relaxed">
                            We adhere to a strict policy of <strong>minimal data retention</strong>. We do not collect personally identifiable information (such as your legal name, physical address, phone number, or payment cards) unless explicitly submitted by you.
                        </p>
                        <p class="text-slate-300 text-sm leading-relaxed">
                            The <em>only</em> data automatically logged during your connection consists of technical network metrics:
                        </p>
                        <div class="bg-slate-900/80 rounded-xl p-4 border border-slate-800 space-y-2 text-xs font-mono text-slate-400">
                            <div class="flex items-center gap-2 text-slate-200 font-semibold">
                                <i class="fa-solid fa-terminal text-brand-cyan"></i> Automatically Transmitted Technical Logs:
                            </div>
                            <ul class="list-disc list-inside space-y-1 pl-2 text-slate-400">
                                <li><strong class="text-slate-300">Internet Protocol (IP) Address:</strong> Required to establish the network socket connection.</li>
                                <li><strong class="text-slate-300">HTTP Headers & User-Agent:</strong> Basic browser type and version for format rendering.</li>
                                <li><strong class="text-slate-300">Timestamps:</strong> Date and time of incoming server requests.</li>
                            </ul>
                        </div>
                    </div>

                    <!-- Clause 2: HIGHLIGHTED IP LOGGING CLAUSE -->
                    <div id="ip-logging" class="legal-section glass-card p-6 rounded-2xl border-2 border-brand-500/40 bg-brand-950/10 space-y-4 relative group">
                        <div class="flex items-center justify-between">
                            <h3 class="text-lg font-bold text-white flex items-center gap-2">
                                <span class="font-mono text-xs text-brand-400 bg-brand-500/20 px-2 py-0.5 rounded border border-brand-500/30">2.0</span>
                                Purpose of IP Address Collection
                            </h3>
                            <button onclick="copySectionLink('ip-logging')" class="text-slate-500 hover:text-slate-300 text-xs transition-all" title="Copy section link">
                                <i class="fa-solid fa-link"></i>
                            </button>
                        </div>
                        <p class="text-slate-300 text-sm leading-relaxed">
                            You should understand how and why your IP address is processed. Your IP address is collected and stored for two explicit, non-commercial reasons:
                        </p>
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                            <div class="p-4 rounded-xl bg-slate-900/90 border border-slate-800 space-y-1.5">
                                <div class="text-brand-400 font-bold text-sm flex items-center gap-2">
                                    <i class="fa-solid fa-network-wired"></i> 1. Online Functionality
                                </div>
                                <p class="text-xs text-slate-400 leading-relaxed">
                                    To route server responses and deliver web page content back to your specific browser or client terminal.
                                </p>
                            </div>
                            <div class="p-4 rounded-xl bg-slate-900/90 border border-rose-900/30 space-y-1.5">
                                <div class="text-rose-400 font-bold text-sm flex items-center gap-2">
                                    <i class="fa-solid fa-shield-cat"></i> 2. Security & Moderation
                                </div>
                                <p class="text-xs text-slate-400 leading-relaxed">
                                    To detect flood attacks, identify unauthorized automated scripts, and enforce access bans for abusive clients.
                                </p>
                            </div>
                        </div>
                    </div>

                    <!-- Clause 3 -->
                    <div id="data-sharing" class="legal-section glass-card p-6 rounded-2xl border border-slate-800/80 space-y-3 relative group">
                        <div class="flex items-center justify-between">
                            <h3 class="text-lg font-bold text-white flex items-center gap-2">
                                <span class="font-mono text-xs text-brand-cyan bg-brand-cyan/10 px-2 py-0.5 rounded border border-brand-cyan/20">3.0</span>
                                Third-Party Sharing & Monetization
                            </h3>
                            <button onclick="copySectionLink('data-sharing')" class="text-slate-600 hover:text-slate-300 text-xs transition-all" title="Copy section link">
                                <i class="fa-solid fa-link"></i>
                            </button>
                        </div>
                        <p class="text-slate-300 text-sm leading-relaxed">
                            We maintain a strict stance against third-party commercial data sharing:
                        </p>
                        <ul class="list-disc list-inside text-sm text-slate-400 space-y-1.5 pl-2">
                            <li>We <strong class="text-white">do not sell, trade, or lease</strong> IP addresses or server logs to advertising networks, marketers, or data brokers.</li>
                            <li>Data is only disclosed if mandated by a enforceable legal court order or valid law enforcement subpoena.</li>
                        </ul>
                    </div>

                    <!-- Clause 4 -->
                    <div id="security" class="legal-section glass-card p-6 rounded-2xl border border-slate-800/80 space-y-3 relative group">
                        <div class="flex items-center justify-between">
                            <h3 class="text-lg font-bold text-white flex items-center gap-2">
                                <span class="font-mono text-xs text-brand-cyan bg-brand-cyan/10 px-2 py-0.5 rounded border border-brand-cyan/20">4.0</span>
                                Security & Log Retention
                            </h3>
                            <button onclick="copySectionLink('security')" class="text-slate-600 hover:text-slate-300 text-xs transition-all" title="Copy section link">
                                <i class="fa-solid fa-link"></i>
                            </button>
                        </div>
                        <p class="text-slate-300 text-sm leading-relaxed">
                            Standard connection logs are automatically rotated and purged periodically. However, IP addresses added to active access-ban lists are retained indefinitely to maintain effective network security barriers against banned users.
                        </p>
                    </div>

                </section>

            </div>
        </div>

    </main>

    <!-- Toast Notification Box for Actions -->
    <div id="toast" class="fixed bottom-6 right-6 z-50 transform translate-y-20 opacity-0 transition-all duration-300 glass-card border border-brand-500/40 text-white px-4 py-3 rounded-xl shadow-2xl flex items-center gap-3 pointer-events-none">
        <i class="fa-solid fa-circle-check text-brand-400 text-lg"></i>
        <span id="toastMsg" class="text-xs sm:text-sm font-medium">Action completed successfully</span>
    </div>

    <!-- Footer -->
    <footer class="border-t border-slate-800/80 glass-card mt-16 py-8 relative z-10 text-center text-xs text-slate-500">
        <div class="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div class="flex items-center space-x-2">
                <i class="fa-solid fa-shield-halved text-brand-500"></i>
                <span>&copy; 2026 All Rights Reserved.</span>
            </div>
            <div class="flex items-center space-x-4 text-slate-400">
                <a href="#acceptance" class="hover:text-white transition-colors">Terms</a>
                <span>•</span>
                <a href="#data-collection" class="hover:text-white transition-colors">Privacy Policy</a>
            </div>
        </div>
    </footer>

    <!-- Interactive JavaScript -->
    <script>
        // Copy share link helper
        function copyPageLink() {
            const url = window.location.href;
            copyToClipboard(url, "Page link copied to clipboard!");
        }

        // Copy section direct anchor link
        function copySectionLink(sectionId) {
            const url = window.location.origin + window.location.pathname + '#' + sectionId;
            copyToClipboard(url, "Direct section link copied!");
        }

        // Fallback for document.execCommand Clipboard
        function copyToClipboard(text, message) {
            const input = document.createElement('textarea');
            input.value = text;
            document.body.appendChild(input);
            input.select();
            try {
                document.execCommand('copy');
                showToast(message);
            } catch (err) {
                console.error('Failed to copy text', err);
            }
            document.body.removeChild(input);
        }

        // Toast Notification System
        function showToast(message) {
            const toast = document.getElementById('toast');
            const toastMsg = document.getElementById('toastMsg');
            toastMsg.textContent = message;
            toast.classList.remove('translate-y-20', 'opacity-0');
            toast.classList.add('translate-y-0', 'opacity-100');

            setTimeout(() => {
                toast.classList.remove('translate-y-0', 'opacity-100');
                toast.classList.add('translate-y-20', 'opacity-0');
            }, 3000);
        }

        // Live Search Filter Functionality
        const desktopSearch = document.getElementById('searchInput');
        const mobileSearch = document.getElementById('mobileSearchInput');
        const clearBtn = document.getElementById('clearSearch');
        const sections = document.querySelectorAll('.legal-section');
        const resultCount = document.getElementById('searchResultCount');

        function performSearch(query) {
            const filter = query.toLowerCase().trim();
            let matches = 0;

            if (filter !== "") {
                clearBtn.classList.remove('hidden');
            } else {
                clearBtn.classList.add('hidden');
            }

            sections.forEach(section => {
                const text = section.innerText.toLowerCase();
                if (text.includes(filter)) {
                    section.style.display = "block";
                    matches++;
                } else {
                    section.style.display = "none";
                }
            });

            if (filter !== "") {
                resultCount.classList.remove('hidden');
                resultCount.textContent = `${matches} clause${matches === 1 ? '' : 's'} found`;
            } else {
                resultCount.classList.add('hidden');
            }
        }

        if (desktopSearch) {
            desktopSearch.addEventListener('input', (e) => {
                if (mobileSearch) mobileSearch.value = e.target.value;
                performSearch(e.target.value);
            });
        }

        if (mobileSearch) {
            mobileSearch.addEventListener('input', (e) => {
                if (desktopSearch) desktopSearch.value = e.target.value;
                performSearch(e.target.value);
            });
        }

        if (clearBtn) {
            clearBtn.addEventListener('click', () => {
                if (desktopSearch) desktopSearch.value = "";
                if (mobileSearch) mobileSearch.value = "";
                performSearch("");
            });
        }

        // Highlight Active Link on Scroll
        window.addEventListener('scroll', () => {
            let current = '';
            sections.forEach(section => {
                const sectionTop = section.offsetTop;
                const sectionHeight = section.clientHeight;
                if (pageYOffset >= (sectionTop - 150)) {
                    current = section.getAttribute('id');
                }
            });

            document.querySelectorAll('.toc-link').forEach(a => {
                a.classList.remove('bg-slate-800', 'text-white', 'font-semibold');
                if (a.getAttribute('href') === `#${current}`) {
                    a.classList.add('bg-slate-800', 'text-white', 'font-semibold');
                }
            });
        });
    </script>
</body>
</html>