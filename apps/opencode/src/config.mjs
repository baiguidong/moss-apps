export function provider(endpoint, { model, token }) {
  const name = 'moss/' + model
  return {
    model: name, small_model: name, enabled_providers: ['moss'], autoupdate: false,
    provider: { moss: { name: 'Moss', npm: '@ai-sdk/anthropic',
      options: { baseURL: endpoint + '/v1', apiKey: token }, models: { [model]: { name: model } } } },
  }
}
