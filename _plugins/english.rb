# frozen_string_literal: true

require 'cgi'

# Chinese posts own the URLs, dates and taxonomy. English copy is keyed by filename slug.
module Jekyll
  class EnglishEdition < Generator
    priority :low

    def generate(site)
      @site = site
      @en = site.data.fetch('en')
      @categories = {}
      site.data.fetch('categories').each do |source|
        name = source['name']
        copy = @en['categories'][name]
        next unless copy

        @categories[name] = source.merge(copy).merge('url' => "/en/categories/#{copy['slug']}/", 'count' => 0)
      end
      @en['sections'] = @categories.values
      @tags = Hash.new { |hash, key| hash[key] = [] }
      entries = site.posts.docs.reverse.filter_map { |post| translate(post) }
      @en['entries'] = entries
      @en['topics'] = @tags.sort.to_h
      @en['popular'] = @tags.keys.sort_by { |key| [-@tags[key].size, key] }.first(10)
      @categories.each do |name, category|
        members = entries.select { |item| item['category'] == name }
        next if members.empty?

        create(category['url'], "/categories/#{Utils.slugify(name)}/", 'category',
               category['label'], category['description'], 'members' => members)
      end
      localize_gallery
      # Pair by the final URL so collection documents and generated archives work alike.
      pairs = site.pages.filter_map do |page|
        [page.data['original'], page.url] if page.data['lang'] == 'en' && page.data['original']
      end
      # Archives may expose a percent-encoded URL while Liquid uses the decoded path.
      @en['links'] = pairs.each_with_object({}) do |(path, target), links|
        links[path] = target
        links[path.split('/', -1).map { |part| CGI.escape(part) }.join('/')] = target
      end
    end

    private

    def create(path, original, section, title, description, extra)
      page = PageWithoutAFile.new(@site, @site.source, path.delete_prefix('/'), 'index.html')
      page.data.merge!('layout' => 'english', 'lang' => 'en', 'section' => section,
                       'permalink' => path, 'original' => original,
                       'title' => title, 'description' => description)
      page.data.merge!(extra)
      @site.pages << page
    end

    def translate(post)
      slug = File.basename(post.path, '.*').sub(/^\d{4}-\d{2}-\d{2}-/, '')
      copy = @en['posts'][slug]
      unless copy
        Jekyll.logger.warn 'English summary missing:', slug
        return
      end

      name = post.data['categories'].first
      category = @categories.fetch(name)
      category['count'] += 1
      tags = Array(post.data['tags']).map { |tag| @en['tags'].fetch(tag, tag) }.uniq
      entry = copy.merge('category' => name, 'label' => category['label'], 'color' => category['color'],
                         'category_url' => category['url'], 'date' => post.date, 'tags' => tags,
                         'recent' => !post.data['hidden'] && !post.data['pin'],
                         'url' => "/en/posts/#{slug}/", 'original' => post.url)
      tags.each { |tag| @tags[tag] << entry }
      create(entry['url'], post.url, 'summary', copy['title'], copy['summary'], 'entry' => entry)
      entry
    end

    def localize_gallery
      gallery = @site.data.fetch('gallery')
      copy = @en.fetch('gallery')
      @en['albums'] = gallery['albums'].map do |album|
        tracks = Array(album['tracks']).map do |ref|
          ref.merge(copy['tracks'].fetch(ref['id'], {}))
        end
        album.merge('name' => album['en'], 'en' => nil,
                    'subtitle' => copy['cities'][album['id']], 'tracks' => tracks)
      end
      @en['photos'] = gallery['photos'].map { |photo| photo.merge(copy['photos'].fetch(photo['id'], {})) }
    end
  end
end

# Chirpy and the standalone gallery have separate heads. Add reciprocal links to both.
Jekyll::Hooks.register [:pages, :documents], :post_render do |page|
  next unless page.output_ext == '.html'

  links = page.site.data.dig('en', 'links')
  next unless links

  zh = page.data['lang'] == 'en' ? page.data['original'] : page.url
  en = links[zh]
  next unless en

  root = page.site.config['url'].to_s + page.site.config['baseurl'].to_s
  alternates = { 'zh-CN' => zh, 'en' => en, 'x-default' => zh }.map do |language, path|
    %(<link rel="alternate" hreflang="#{language}" href="#{root}#{path}">)
  end
  # Chirpy's production compressor omits the optional closing head tag.
  page.output = page.output.sub(%r{</head>|<body\b}i) { |boundary| alternates.join + boundary }
end
