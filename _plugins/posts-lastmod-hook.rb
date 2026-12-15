#!/usr/bin/env ruby
#
# Check for changed posts (skip category landing pages so they do not crowd Recent Updates)

require 'yaml'

Jekyll::Hooks.register :posts, :post_init do |post|
  @landing_slugs ||= begin
    cat_file = File.join(post.site.source, '_data', 'categories.yml')
    cats = File.exist?(cat_file) ? (YAML.safe_load(File.read(cat_file)) || []) : []
    cats.map { |c| c['landing'] }.compact
  rescue StandardError
    []
  end

  slug = File.basename(post.path, '.*').sub(/^\d{4}-\d{2}-\d{2}-/, '')
  next if @landing_slugs.include?(slug)

  commit_num = `git rev-list --count HEAD "#{ post.path }"`

  if commit_num.to_i > 1
    lastmod_date = `git log -1 --pretty="%ad" --date=iso "#{ post.path }"`
    post.data['last_modified_at'] = lastmod_date
  end

end
