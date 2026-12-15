---
# the default layout is 'page'
icon: fas fa-info-circle
order: 4
title: About
---

<!-- Photo -->
<div class="about-photo-wrapper mb-4">
  <img
    src="{{ '/assets/img/about-coast.webp' | relative_url }}"
    alt="付琦麟（Fu Qilin）"
    class="about-banner-photo"
    width="1024"
    height="682"
    loading="eager"
  />
</div>

<!-- About Me -->
<div class="section" id="about-me">
  <h3 class="section-title">关于我</h3>
  <div class="section-body">
    <p>你好，我是 <strong>付琦麟（Fu Qilin）</strong>，现居上海的电子信息硕士研究生，目前主要关注 AI、计算机体系结构与天基算力。</p>
    <p>这里用来记录我读过的资料、写过的技术笔记和折腾出来的小工具。习惯边学边做，在真实问题里把概念摸透。</p>
    <p><strong><a href="https://github.com/70asunflower" target="_blank" rel="noopener">查看我的 GitHub →</a></strong></p>
  </div>
</div>

<!-- Education -->
<div class="section" id="education">
  <h3 class="section-title">教育背景</h3>
  <div class="section-body">

    <div class="card">
      <div class="experience-item">
        <div class="institution-logo logo-suat" title="深圳理工大学"></div>
        <div class="experience-content">
          <p class="exp-title"><strong>深圳理工大学</strong><span class="exp-badge">联合培养</span></p>
          <p class="exp-detail">电子信息 · 工程硕士（Master of Engineering）</p>
          <p class="exp-period">2025 – 至今</p>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="experience-item">
        <div class="institution-logo logo-sustech" title="南方科技大学"></div>
        <div class="experience-content">
          <p class="exp-title"><strong>南方科技大学</strong><span class="exp-badge">联合培养</span></p>
          <p class="exp-detail">电子信息 · 工程硕士（Master of Engineering）</p>
          <p class="exp-period">2025 – 至今</p>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="experience-item">
        <div class="institution-logo logo-ahu" title="安徽大学"></div>
        <div class="experience-content">
          <p class="exp-title"><strong>安徽大学</strong></p>
          <p class="exp-detail">电子科学与技术 · 工学学士（Bachelor of Engineering）</p>
          <p class="exp-period">2020 – 2024</p>
        </div>
      </div>
    </div>

  </div>
</div>

<!-- Experience -->
<div class="section" id="experience">
  <h3 class="section-title">实践经历</h3>
  <div class="section-body">
    <div class="card timeline-item">
      <div class="experience-item">
        <div class="experience-content">
          <p class="exp-title"><strong>独立开发者（Freelance Developer）</strong></p>
          <p class="exp-detail">全栈开发、AI 工作流与自动化工具</p>
          <p class="exp-period">2024 – 至今</p>
        </div>
      </div>
    </div>
  </div>
</div>

<!-- Projects -->
<div class="section" id="projects">
  <h3 class="section-title">开源项目</h3>
  <div class="section-body">
    {% for p in site.data.projects %}
      {% assign stats = site.data.projects_stats[p.repo] %}
      <div class="project-card">
        <a href="https://github.com/{{ p.repo }}" class="project-name">{{ p.name }}</a>
        {% if stats %}
          <span class="project-stats">{% if stats.stars > 0 %}<i class="fas fa-star fa-fw"></i> {{ stats.stars }} · {% elsif stats.language %}{{ stats.language }} · {% endif %}更新于 {{ stats.pushed_at }}</span>
        {% endif %}
        <br>
        {{ p.desc }}
      </div>
    {% endfor %}
  </div>
</div>


<style>
/* ===== Luka-style About Me Page ===== */

/* Accent color — warm brown-orange, WCAG AA compliant & adapts to Chirpy dark mode */
:root {
  --about-accent: #a55534;
  --about-accent-rgb: 165, 85, 52;
  --about-secondary: #635d55;
  --about-logo-bg: transparent;
}

@media (prefers-color-scheme: dark) {
  html:not([data-mode]):not([data-bs-theme]) {
    --about-accent: #e28a67;
    --about-accent-rgb: 226, 138, 103;
    --about-secondary: #a59f94;
    --about-logo-bg: rgba(255, 255, 255, 0.92);
  }
}

html[data-mode="dark"],
html[data-bs-theme="dark"] {
  --about-accent: #e28a67;
  --about-accent-rgb: 226, 138, 103;
  --about-secondary: #a59f94;
  --about-logo-bg: rgba(255, 255, 255, 0.92);
}

/* Photo — landscape coastal portrait; override Chirpy's auto-injected .img-link wrapper */
.about-photo-wrapper {
  overflow: hidden;
  border-radius: 14px;
  border: 1px solid var(--main-border-color, rgba(var(--about-accent-rgb), 0.22));
}

.about-photo-wrapper a.img-link,
.about-photo-wrapper .popup {
  display: block !important;
  width: 100% !important;
  margin: 0 !important;
  border: none !important;
  border-radius: 0 !important;
}

.about-banner-photo {
  display: block;
  width: 100% !important;
  max-width: none !important;
  height: clamp(240px, 38vw, 380px);
  object-fit: cover;
  object-position: 48% 68%;
  margin: 0 !important;
}

.exp-badge {
  display: inline-block;
  margin-left: 8px;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
  color: var(--about-accent);
  background: rgba(var(--about-accent-rgb), 0.10);
  vertical-align: middle;
}

/* Section */
.section {
  margin-bottom: 2rem;
}

.section-title {
  display: inline-block;
  margin: 0 0 18px;
  padding-bottom: 10px;
  border-bottom: 2px solid var(--about-accent);
  color: var(--about-accent);
  font-size: 19px;
  font-weight: 600;
}

.section-body p {
  margin: 0 0 14px;
  line-height: 1.75;
  color: var(--text-color);
}

/* Card — Luka style: transparent, no background */
.card {
  background: transparent;
  padding: 0;
  box-shadow: none;
  border: none;
  border-radius: 0;
  margin-bottom: 16px;
  cursor: default;
}

.section-body .card:last-child {
  margin-bottom: 0;
}

/* Experience items */
.experience-item {
  display: flex;
  align-items: flex-start;
  gap: 16px;
}

.institution-logo {
  width: 52px;
  height: 52px;
  flex-shrink: 0;
  border-radius: 10px;
  background-color: var(--about-logo-bg);
  background-size: 82%;
  background-repeat: no-repeat;
  background-position: center;
  cursor: default;
}

.logo-suat { background-image: url("/assets/img/suat.svg"); }
.logo-sustech { background-image: url("/assets/img/sustech-logo.svg"); }
.logo-ahu { background-image: url("/assets/img/ahu-logo.svg"); }

.experience-content {
  flex: 1;
}

.experience-content p {
  margin: 0 0 2px;
}

.exp-title {
  font-size: 15px;
  color: var(--text-color);
}

.exp-detail {
  font-size: 14px;
  color: var(--about-secondary);
}

.exp-period {
  font-size: 13px;
  color: var(--about-accent);
  font-weight: 500;
  margin-bottom: 0;
}

/* Timeline — Luka style with gradient line + dot */
.timeline-item {
  position: relative;
  margin-left: 20px;
  padding-left: 8px;
  padding-bottom: 20px;
}

.timeline-item::before {
  content: "";
  position: absolute;
  left: -20px;
  top: 0;
  bottom: 0;
  width: 2px;
  background: linear-gradient(to bottom, var(--about-accent), rgba(var(--about-accent-rgb), 0.12));
}

.timeline-item:last-child::before {
  bottom: 50%;
}

.timeline-item::after {
  content: "";
  position: absolute;
  left: -25px;
  top: 22px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--about-accent);
  border: 2px solid var(--card-bg, #fff);
}

/* Project cards */
.project-card {
  font-size: 16px;
  line-height: 1.7;
  padding: 0 0 14px;
  color: var(--text-color);
}

.project-name {
  font-weight: 600;
  font-size: 16px;
}



.project-card + .project-card {
  padding-top: 8px;
  border-top: 1px dashed rgba(var(--about-accent-rgb), 0.25);
}

/* Repo stats pill (from _data/projects_stats.json, synced by Actions) */
.project-stats {
  display: inline-block;
  margin-left: 10px;
  padding: 1px 9px;
  border-radius: 999px;
  font-size: 12px;
  color: var(--about-secondary);
  border: 1px solid rgba(var(--about-accent-rgb), 0.3);
}

/* Links in about page */
.section-body a {
  color: var(--about-accent);
  text-decoration: none;
  border-bottom: 1px solid rgba(var(--about-accent-rgb), 0.3);
  transition: border-color 0.2s;
}

.section-body a:hover {
  border-bottom-color: var(--about-accent);
}

/* Responsive */
@media (max-width: 640px) {
  .experience-item {
    gap: 12px;
  }
  .institution-logo {
    width: 44px;
    height: 44px;
  }
  .section-title {
    font-size: 18px;
  }
}
</style>




